use crate::credentials::AccountSecret;
use crate::db::MailError;
use crate::models::{Account, Attachment, OutboundMessage};
use base64::Engine as _;
use lettre::{
    message::{
        header::{ContentId, ContentTransferEncoding, ContentType},
        Body, Mailbox, MultiPart, SinglePart,
    },
    transport::smtp::{
        authentication::{Credentials, Mechanism, DEFAULT_MECHANISMS},
        client::{SmtpConnection, TlsParameters},
        commands::{Data, Mail, Rcpt},
        extension::{ClientId, Extension, MailBodyParameter, MailParameter},
        SmtpTransportBuilder,
    },
    Message, SmtpTransport, Transport,
};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AttachmentEncoding {
    SevenBit,
    Base64,
}

/// 流式判定附件编码：短 ASCII 文本保持 7bit；二进制、非 ASCII 或超长行用 base64。
/// 整封 MIME 不再为了选择编码而把附件全部读进内存。
pub(crate) struct AttachmentEncodingDetector {
    seven_bit: bool,
    line_len: usize,
}

impl AttachmentEncodingDetector {
    pub(crate) fn new() -> Self {
        Self {
            seven_bit: true,
            line_len: 0,
        }
    }

    pub(crate) fn update(&mut self, bytes: &[u8]) {
        if !self.seven_bit {
            return;
        }
        for &byte in bytes {
            if byte == b'\n' {
                if self.line_len >= 76 {
                    self.seven_bit = false;
                    return;
                }
                self.line_len = 0;
            } else {
                if !(byte == b'\t' || byte == b'\r' || (0x20..=0x7e).contains(&byte)) {
                    self.seven_bit = false;
                    return;
                }
                self.line_len += 1;
                if self.line_len >= 76 {
                    self.seven_bit = false;
                    return;
                }
            }
        }
    }

    pub(crate) fn finish(self) -> AttachmentEncoding {
        if self.seven_bit {
            AttachmentEncoding::SevenBit
        } else {
            AttachmentEncoding::Base64
        }
    }
}

/// 已打开、已按摘要授权并保持文件句柄的附件。后续保存副本和构建 MIME 都复用
/// 同一句柄；写入 spool 时会再次校验摘要，发现原地替换立即丢弃临时 MIME。
pub(crate) struct VerifiedAttachmentFile {
    pub(crate) file: File,
    pub(crate) size_bytes: i64,
    pub(crate) digest: String,
    pub(crate) encoding: AttachmentEncoding,
}

/// 原生磁盘上的最终 MIME。SMTP 上传和 IMAP APPEND 均从该文件按块读取，
/// 临时文件在释放时清理；发送与留档使用同一份字节。
pub(crate) struct OutboundSpool {
    file: File,
    len: u64,
    is_ascii: bool,
    envelope: lettre::address::Envelope,
}

impl OutboundSpool {
    pub(crate) fn len(&self) -> u64 {
        self.len
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.len == 0
    }

    pub(crate) fn open_reader(&self) -> Result<File, MailError> {
        let mut file = self
            .file
            .try_clone()
            .map_err(|error| MailError::Smtp(format!("无法重新打开已暂存的邮件内容：{error}")))?;
        file.seek(SeekFrom::Start(0))
            .map_err(|error| MailError::Smtp(format!("无法重新读取已暂存的邮件内容：{error}")))?;
        Ok(file)
    }
}

/// Counts MIME bytes handed to the socket, not remote receipt or delivery.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UploadProgress {
    Writing { written: usize, total: usize },
    AwaitingConfirmation { total: usize },
}

pub(crate) struct ProgressTransport {
    connection: SmtpConnection,
}

impl ProgressTransport {
    pub(crate) fn is_connected(&mut self) -> bool {
        self.connection.test_connected()
    }

    pub(crate) fn connect(account: &Account, secret: &AccountSecret) -> Result<Self, MailError> {
        let (host, port) = parse_smtp_endpoint(&account.smtp_host)?;
        let tls = TlsParameters::new(host.clone())
            .map_err(|error| MailError::Smtp(format!("SMTP 连接配置失败：{error}")))?;
        let hello = ClientId::default();
        let mut connection = SmtpConnection::connect(
            (host.as_str(), port),
            Some(Duration::from_secs(20)),
            &hello,
            (port == 465).then_some(&tls),
            None,
        )
        .map_err(|error| classify_pre_data_error(error, "连接发送服务器"))?;
        if port != 465 {
            connection
                .starttls(&tls, &hello)
                .map_err(|error| classify_pre_data_error(error, "建立安全连接"))?;
        }
        let (credentials, mechanisms) = match secret {
            AccountSecret::Password(password) => (
                Credentials::new(account.email.clone(), password.to_string()),
                DEFAULT_MECHANISMS.to_vec(),
            ),
            AccountSecret::OAuth2(bundle) => (
                Credentials::new(account.email.clone(), bundle.access_token.clone()),
                vec![Mechanism::Xoauth2],
            ),
        };
        connection
            .auth(&mechanisms, &credentials)
            .map_err(|error| classify_pre_data_error(error, "SMTP 认证"))?;
        Ok(Self { connection })
    }

    #[allow(dead_code)]
    pub(crate) fn send(
        &mut self,
        message: &OutboundMessage,
        attachment_bytes: Vec<Vec<u8>>,
        on_progress: &mut impl FnMut(UploadProgress),
    ) -> Result<Vec<u8>, MailError> {
        let email = build_outbound_email(message, Some(attachment_bytes))?;
        let raw = email.formatted();
        let envelope = email.envelope().clone();
        drop(email);
        send_raw_with_progress(&mut self.connection, &envelope, &raw, on_progress)?;
        Ok(raw)
    }

    /// 从原生 spool 文件按 64 KiB 读取并上传；网络与磁盘之间只保留有界块缓冲。
    pub(crate) fn send_spooled(
        &mut self,
        spool: &OutboundSpool,
        on_progress: &mut impl FnMut(UploadProgress),
    ) -> Result<(), MailError> {
        let mut reader = spool.open_reader()?;
        let total = usize::try_from(spool.len)
            .map_err(|_| MailError::Smtp("邮件内容超出可上传大小范围。".to_string()))?;
        send_reader_with_progress(
            &mut self.connection,
            &spool.envelope,
            &mut reader,
            total,
            spool.is_ascii,
            on_progress,
        )
    }
}

/// 延迟报告进度：上一块写入后才增加 written。若读取 spool 时发生 I/O 错误，
/// 用 unwind 中止 lettre 的 DATA 循环并由外层立即 abort 连接，绝不发送结束标记
/// 让服务器接受截断邮件。
struct SpoolReadFailure(String);

struct UploadReaderChunks<'a, R, F> {
    reader: &'a mut R,
    pending: usize,
    written: usize,
    total: usize,
    on_progress: &'a mut F,
    finished: bool,
}

impl<R: Read, F: FnMut(UploadProgress)> Iterator for UploadReaderChunks<'_, R, F> {
    type Item = Vec<u8>;
    fn next(&mut self) -> Option<Self::Item> {
        if self.pending > 0 {
            self.written += self.pending;
            self.pending = 0;
            (self.on_progress)(UploadProgress::Writing {
                written: self.written,
                total: self.total,
            });
        }
        if self.finished {
            return None;
        }
        loop {
            let mut buffer = vec![0_u8; 64 * 1024];
            match self.reader.read(&mut buffer) {
                Ok(0) => {
                    if self.written != self.total {
                        std::panic::panic_any(SpoolReadFailure(format!(
                            "暂存邮件提前结束（已读取 {} / {} 字节）",
                            self.written, self.total
                        )));
                    }
                    self.finished = true;
                    (self.on_progress)(UploadProgress::AwaitingConfirmation { total: self.total });
                    return None;
                }
                Ok(read) => {
                    buffer.truncate(read);
                    self.pending = read;
                    return Some(buffer);
                }
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(error) => {
                    std::panic::panic_any(SpoolReadFailure(format!("读取暂存邮件失败：{error}")));
                }
            }
        }
    }
}

#[allow(dead_code)]
fn send_raw_with_progress<F: FnMut(UploadProgress)>(
    connection: &mut SmtpConnection,
    envelope: &lettre::address::Envelope,
    raw: &[u8],
    on_progress: &mut F,
) -> Result<(), MailError> {
    let mut cursor = raw;
    send_reader_with_progress(
        connection,
        envelope,
        &mut cursor,
        raw.len(),
        raw.is_ascii(),
        on_progress,
    )
}

fn send_reader_with_progress<R: Read, F: FnMut(UploadProgress)>(
    connection: &mut SmtpConnection,
    envelope: &lettre::address::Envelope,
    reader: &mut R,
    total: usize,
    is_ascii: bool,
    on_progress: &mut F,
) -> Result<(), MailError> {
    let mut options = Vec::new();
    if envelope
        .from()
        .into_iter()
        .chain(envelope.to().iter())
        .any(|address| !address.user().is_ascii() || !address.domain().is_ascii())
    {
        if !connection
            .server_info()
            .supports_feature(Extension::SmtpUtfEight)
        {
            return Err(MailError::SmtpPermanent(
                "发送服务器不支持国际化邮箱地址（SMTPUTF8）。".to_string(),
            ));
        }
        options.push(MailParameter::SmtpUtfEight);
    }
    if !is_ascii {
        if !connection
            .server_info()
            .supports_feature(Extension::EightBitMime)
        {
            return Err(MailError::SmtpPermanent(
                "发送服务器不支持邮件内容所需的 8BITMIME。".to_string(),
            ));
        }
        options.push(MailParameter::Body(MailBodyParameter::EightBitMime));
    }
    connection
        .command(Mail::new(envelope.from().cloned(), options))
        .map_err(|error| classify_pre_data_error(error, "准备发件人"))?;
    for recipient in envelope.to() {
        connection
            .command(Rcpt::new(recipient.clone(), vec![]))
            .map_err(|error| classify_pre_data_error(error, "验证收件人"))?;
    }
    connection
        .command(Data)
        .map_err(|error| classify_pre_data_error(error, "准备上传邮件"))?;
    on_progress(UploadProgress::Writing { written: 0, total });
    let chunks = UploadReaderChunks {
        reader,
        pending: 0,
        written: 0,
        total,
        on_progress,
        finished: false,
    };
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        connection.message_iter(chunks)
    })) {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(error)) => Err(classify_send_error(error)),
        Err(payload) => {
            // DATA 尚未以 "\r\n.\r\n" 结束，立即关闭连接让服务器丢弃不完整正文。
            connection.abort();
            let detail = payload
                .downcast_ref::<SpoolReadFailure>()
                .map(|failure| failure.0.clone())
                .unwrap_or_else(|| "读取本地邮件缓冲失败".to_string());
            Err(MailError::Smtp(format!(
                "上传前读取暂存邮件失败，连接已中止，邮件未提交，可稍后重试：{detail}"
            )))
        }
    }
}

#[allow(dead_code)]
pub fn send_outbound(
    account: &Account,
    message: &OutboundMessage,
    secret: &AccountSecret,
) -> Result<Vec<u8>, MailError> {
    let email = build_outbound_email(message, None)?;
    let mailer = authenticated_transport(account, secret)?;
    send_prepared_email(&mailer, email)
}

#[cfg(test)]
pub(crate) fn send_outbound_with_transport(
    mailer: &SmtpTransport,
    message: &OutboundMessage,
    attachment_bytes: Vec<Vec<u8>>,
) -> Result<Vec<u8>, MailError> {
    let email = build_outbound_email(message, Some(attachment_bytes))?;
    send_prepared_email(mailer, email)
}

fn send_prepared_email<T>(mailer: &T, email: Message) -> Result<Vec<u8>, MailError>
where
    T: Transport<Error = lettre::transport::smtp::Error>,
{
    let raw_message = email.formatted();
    let envelope = email.envelope().clone();
    // Transport::send 会再次 formatted()。直接发送同一份 MIME，并在网络等待
    // 前释放 MIME part 的编码缓冲，避免大附件常驻两份完整序列化邮件。
    drop(email);
    mailer
        .send_raw(&envelope, &raw_message)
        .map_err(classify_send_error)?;
    Ok(raw_message)
}

fn classify_send_error(error: lettre::transport::smtp::Error) -> MailError {
    if error.status().is_some_and(|code| code.to_string() == "552") {
        MailError::SmtpPermanent(format!(
            "服务器拒绝接收邮件，可能超出邮件大小或邮箱容量限制；附件编码后体积会增大，请减少附件或核对服务商限制：{error}"
        ))
    } else if error.is_permanent() {
        MailError::SmtpPermanent(format!(
            "发送服务器拒绝了邮件，请检查账号或收件人后再试：{error}"
        ))
    } else if error.is_transient() {
        MailError::Smtp(format!("发送服务器暂时拒绝了邮件，可稍后重试：{error}"))
    } else {
        MailError::SmtpOutcomeUnknown(format!(
            "未收到可靠的发送结果，邮件可能已被服务器接受。已停止自动重发，请先核对已发送文件夹或向收件人确认：{error}"
        ))
    }
}

// Before DATA begins no message body has been sent, so a lost connection
// cannot mean this attempt delivered mail. Do not retry TLS/client errors.
fn classify_pre_data_error(error: lettre::transport::smtp::Error, stage: &str) -> MailError {
    if error.status().is_some_and(|code| code.to_string() == "552") {
        return classify_send_error(error);
    }
    if error.is_permanent() || error.is_client() || error.is_tls() {
        MailError::SmtpPermanent(format!(
            "{stage}失败，邮件尚未提交；请检查账号、收件人或连接配置：{error}"
        ))
    } else {
        MailError::Smtp(format!("{stage}失败，邮件尚未提交，可稍后重试：{error}"))
    }
}

#[allow(dead_code)]
pub fn render_outbound(message: &OutboundMessage) -> Result<Vec<u8>, MailError> {
    Ok(build_outbound_email(message, None)?.formatted())
}

/// 使用已验证附件字节构建 MIME，不会重新从附件路径读取。
#[allow(dead_code)]
pub fn render_outbound_with_attachment_bytes(
    message: &OutboundMessage,
    attachment_bytes: Vec<Vec<u8>>,
) -> Result<Vec<u8>, MailError> {
    Ok(build_outbound_email(message, Some(attachment_bytes))?.formatted())
}

fn transfer_encoding(encoding: AttachmentEncoding) -> ContentTransferEncoding {
    match encoding {
        AttachmentEncoding::SevenBit => ContentTransferEncoding::SevenBit,
        AttachmentEncoding::Base64 => ContentTransferEncoding::Base64,
    }
}

/// 以与真实附件完全相同的头字段/编码类型构造占位 part；正文由 spool 阶段
/// 从已验证文件句柄按块编码写入。占位标记带随机 UUID，不会与正文冲突。
fn placeholder_attachment_part(
    attachment: &Attachment,
    marker: &str,
    encoding: AttachmentEncoding,
    inline: bool,
) -> Result<SinglePart, MailError> {
    let content_type = ContentType::parse(&attachment.mime_type)
        .unwrap_or(ContentType::parse("application/octet-stream").expect("valid fallback MIME"));
    let body = Body::dangerous_pre_encoded(marker.as_bytes().to_vec(), transfer_encoding(encoding));
    if inline {
        Ok(SinglePart::builder()
            .header(content_type)
            .header(ContentId::from(format!(
                "<{}>",
                attachment.content_id.trim()
            )))
            .body(body))
    } else {
        Ok(lettre::message::Attachment::new(attachment.filename.clone()).body(body, content_type))
    }
}

/// 正文结构与既有 branch 保持一致：没有内联附件时 `alternative` 直接作为正文，
/// 不额外包一层 `related`。
fn build_skeleton_body_tree(
    message: &OutboundMessage,
    markers: &[String],
    encodings: &[AttachmentEncoding],
    html_uses_cid: bool,
) -> Result<MultiPart, MailError> {
    let alternative = if message.html_body.trim().is_empty() {
        MultiPart::alternative().singlepart(SinglePart::plain(message.body.clone()))
    } else {
        MultiPart::alternative()
            .singlepart(SinglePart::plain(message.body.clone()))
            .singlepart(SinglePart::html(rich_body_with_original_quote(message)))
    };
    let inline_indices = message
        .attachments
        .iter()
        .enumerate()
        .filter(|(_, attachment)| is_inline_attachment(attachment, html_uses_cid))
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    if inline_indices.is_empty() {
        return Ok(alternative);
    }
    let mut related = MultiPart::related().multipart(alternative);
    for index in inline_indices {
        related = related.singlepart(placeholder_attachment_part(
            &message.attachments[index],
            &markers[index],
            encodings[index],
            true,
        )?);
    }
    Ok(related)
}

fn build_streaming_skeleton(
    message: &OutboundMessage,
    markers: &[String],
    encodings: &[AttachmentEncoding],
) -> Result<Message, MailError> {
    if message.attachments.len() != markers.len() || markers.len() != encodings.len() {
        return Err(MailError::Smtp(
            "附件流式构建计划与附件数量不一致，已拒绝发送。".to_string(),
        ));
    }
    if message
        .attachments
        .iter()
        .any(|attachment| attachment.filename.trim().is_empty())
    {
        return Err(MailError::SmtpPermanent(
            "附件缺少文件名，已拒绝构建邮件。".to_string(),
        ));
    }
    let builder = outbound_builder(message)?;
    let html_present = !message.html_body.trim().is_empty();
    let html_uses_cid = html_present && message.html_body.to_ascii_lowercase().contains("cid:");
    let regular_indices = message
        .attachments
        .iter()
        .enumerate()
        .filter(|(_, attachment)| !is_inline_attachment(attachment, html_uses_cid))
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    if regular_indices.is_empty() && !html_present {
        return builder
            .header(ContentType::TEXT_PLAIN)
            .body(message.body.clone())
            .map_err(|error| MailError::Smtp(format!("邮件构建失败：{error}")));
    }
    let body_part = build_skeleton_body_tree(message, markers, encodings, html_uses_cid)?;
    if regular_indices.is_empty() {
        return builder
            .multipart(body_part)
            .map_err(|error| MailError::Smtp(format!("邮件构建失败：{error}")));
    }
    let mut mixed = MultiPart::mixed().multipart(body_part);
    for index in regular_indices {
        mixed = mixed.singlepart(placeholder_attachment_part(
            &message.attachments[index],
            &markers[index],
            encodings[index],
            false,
        )?);
    }
    builder
        .multipart(mixed)
        .map_err(|error| MailError::Smtp(format!("邮件构建失败：{error}")))
}

fn smtp_spool_error(context: &str, error: impl std::fmt::Display) -> MailError {
    MailError::Smtp(format!("{context}：{error}"))
}

fn write_verified_attachment<W: Write>(
    writer: &mut W,
    verified: &mut VerifiedAttachmentFile,
    filename: &str,
) -> Result<(), MailError> {
    if verified.size_bytes < 0 {
        return Err(MailError::SmtpPermanent(format!(
            "附件大小无效，已拒绝构建邮件：{filename}"
        )));
    }
    verified
        .file
        .seek(SeekFrom::Start(0))
        .map_err(|error| smtp_spool_error("读取附件失败", format!("{filename}：{error}")))?;
    let mut hasher = Sha256::new();
    let mut total = 0_u64;
    match verified.encoding {
        AttachmentEncoding::SevenBit => {
            let mut buffer = [0_u8; 64 * 1024];
            loop {
                let read = verified.file.read(&mut buffer).map_err(|error| {
                    smtp_spool_error("读取附件失败", format!("{filename}：{error}"))
                })?;
                if read == 0 {
                    break;
                }
                total = total.saturating_add(read as u64);
                if total > verified.size_bytes as u64 {
                    break;
                }
                hasher.update(&buffer[..read]);
                writer
                    .write_all(&buffer[..read])
                    .map_err(|error| smtp_spool_error("写入邮件缓冲失败", error))?;
            }
        }
        AttachmentEncoding::Base64 => {
            let mut input = [0_u8; 57 * 1024];
            let mut encoded = [0_u8; 76];
            let mut first_line = true;
            loop {
                let read = verified.file.read(&mut input).map_err(|error| {
                    smtp_spool_error("读取附件失败", format!("{filename}：{error}"))
                })?;
                if read == 0 {
                    break;
                }
                total = total.saturating_add(read as u64);
                if total > verified.size_bytes as u64 {
                    break;
                }
                hasher.update(&input[..read]);
                for chunk in input[..read].chunks(57) {
                    if !first_line {
                        writer
                            .write_all(b"\r\n")
                            .map_err(|error| smtp_spool_error("写入邮件缓冲失败", error))?;
                    }
                    let encoded_len = base64::engine::general_purpose::STANDARD
                        .encode_slice(chunk, &mut encoded)
                        .map_err(|error| smtp_spool_error("附件编码失败", error))?;
                    writer
                        .write_all(&encoded[..encoded_len])
                        .map_err(|error| smtp_spool_error("写入邮件缓冲失败", error))?;
                    first_line = false;
                }
            }
        }
    }
    if total != verified.size_bytes as u64 {
        return Err(MailError::Smtp(format!(
            "附件在读取期间发生变化（{} 字节 ≠ 预期 {} 字节），已拒绝发送：{filename}",
            total, verified.size_bytes
        )));
    }
    let digest = hasher.finalize();
    let digest_hex = digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    if digest_hex != verified.digest {
        return Err(MailError::Smtp(format!(
            "附件内容在构建邮件期间发生变化，摘要不一致，已拒绝发送：{filename}"
        )));
    }
    Ok(())
}

/// 把整封 MIME 流式写入私有临时文件。非附件正文/头部由 lettre 生成骨架，
/// 附件在占位标记处从已验证文件句柄以 64KiB 循环编码写入，堆内存与附件大小无关。
pub(crate) fn spool_outbound_mime(
    message: &OutboundMessage,
    verified_files: &mut [VerifiedAttachmentFile],
) -> Result<OutboundSpool, MailError> {
    if message.attachments.len() != verified_files.len() {
        return Err(MailError::Smtp(
            "附件验证结果与邮件附件数量不一致，已拒绝发送。".to_string(),
        ));
    }
    for (attachment, verified) in message.attachments.iter().zip(verified_files.iter()) {
        if attachment.size_bytes < 0 || verified.size_bytes != attachment.size_bytes {
            return Err(MailError::SmtpPermanent(
                "附件内容长度与验证记录不一致，已拒绝构建邮件。".to_string(),
            ));
        }
    }
    // 先校验所有附件打开句柄可回卷，且编码已确定。
    let markers = (0..message.attachments.len())
        .map(|index| {
            format!(
                "BETTER_EMAIL_MIME_SPOOL_{}_{}_PLACEHOLDER",
                index,
                uuid::Uuid::new_v4().simple()
            )
        })
        .collect::<Vec<_>>();
    let encodings = verified_files
        .iter()
        .map(|verified| verified.encoding)
        .collect::<Vec<_>>();
    let skeleton_email = build_streaming_skeleton(message, &markers, &encodings)?;
    let envelope = skeleton_email.envelope().clone();
    let skeleton = skeleton_email.formatted();
    let is_ascii = skeleton.is_ascii();
    let mut replacements = Vec::with_capacity(markers.len());
    for (index, marker) in markers.iter().enumerate() {
        let position = skeleton
            .windows(marker.len())
            .position(|window| window == marker.as_bytes())
            .ok_or_else(|| MailError::Smtp("构建邮件缓冲失败：未找到附件占位位置。".to_string()))?;
        replacements.push((position, position + marker.len(), index));
    }
    replacements.sort_unstable_by_key(|(start, _, _)| *start);
    if replacements.windows(2).any(|pair| pair[0].1 > pair[1].0) {
        return Err(MailError::Smtp(
            "构建邮件缓冲失败：附件占位位置重叠。".to_string(),
        ));
    }
    let created = (|| -> Result<(File, u64), MailError> {
        // tempfile 使用匿名/句柄绑定临时文件：进程崩溃时由内核自动回收，不把
        // 含完整邮件正文的 MIME 遗留为可被其他进程读取的 /tmp 文件。
        let file =
            tempfile::tempfile().map_err(|error| smtp_spool_error("创建邮件缓冲失败", error))?;
        let mut writer = BufWriter::with_capacity(64 * 1024, file);
        let mut cursor = 0_usize;
        for (start, end, index) in &replacements {
            writer
                .write_all(&skeleton[cursor..*start])
                .map_err(|error| smtp_spool_error("写入邮件缓冲失败", error))?;
            let attachment = &message.attachments[*index];
            write_verified_attachment(
                &mut writer,
                &mut verified_files[*index],
                &attachment.filename,
            )?;
            cursor = *end;
        }
        writer
            .write_all(&skeleton[cursor..])
            .map_err(|error| smtp_spool_error("写入邮件缓冲失败", error))?;
        writer
            .flush()
            .map_err(|error| smtp_spool_error("刷新邮件缓冲失败", error))?;
        let file = writer
            .into_inner()
            .map_err(|error| smtp_spool_error("刷新邮件缓冲失败", error.into_error()))?;
        let len = file
            .metadata()
            .map_err(|error| smtp_spool_error("读取邮件缓冲大小失败", error))?
            .len();
        Ok((file, len))
    })();
    match created {
        Ok((file, len)) => Ok(OutboundSpool {
            file,
            len,
            is_ascii,
            envelope,
        }),
        Err(error) => Err(error),
    }
}

pub fn outbound_message_id(message: &OutboundMessage) -> String {
    if !message.message_id_header.trim().is_empty() {
        return message.message_id_header.clone();
    }
    // Preserve the identifiers of legacy in-flight messages across upgrades.
    format!(
        "<better-email-{}-{}@better-email.local>",
        message.account_id, message.id
    )
}

fn build_outbound_email(
    message: &OutboundMessage,
    attachment_bytes: Option<Vec<Vec<u8>>>,
) -> Result<Message, MailError> {
    if let Some(bytes) = attachment_bytes.as_ref() {
        if bytes.len() != message.attachments.len() {
            return Err(MailError::Smtp(
                "附件验证结果与邮件附件数量不一致，已拒绝发送。".to_string(),
            ));
        }
        if bytes
            .iter()
            .zip(&message.attachments)
            .any(|(bytes, attachment)| {
                attachment.size_bytes < 0 || bytes.len() as u64 != attachment.size_bytes as u64
            })
        {
            return Err(MailError::SmtpPermanent(
                "附件内容长度与验证记录不一致，已拒绝构建邮件。".to_string(),
            ));
        }
    }
    if message
        .attachments
        .iter()
        .any(|attachment| attachment.filename.trim().is_empty())
    {
        return Err(MailError::SmtpPermanent(
            "附件缺少文件名，已拒绝构建邮件。".to_string(),
        ));
    }
    let builder = outbound_builder(message)?;
    build_email(builder, message, attachment_bytes)
}

fn outbound_builder(
    message: &OutboundMessage,
) -> Result<lettre::message::MessageBuilder, MailError> {
    let mut builder = Message::builder()
        .from(mailbox(&message.sender_name, &message.sender_email)?)
        .subject(&message.subject)
        .message_id(Some(outbound_message_id(message)));
    if let Some(in_reply_to) = normalized_thread_header(&message.in_reply_to_header, "In-Reply-To")?
    {
        builder = builder.in_reply_to(in_reply_to);
    }
    if let Some(references) = normalized_thread_header(&message.references_header, "References")? {
        builder = builder.references(references);
    }
    if !message.reply_to.trim().is_empty() {
        builder = builder.reply_to(mailbox("", &message.reply_to)?);
    }
    for recipient in split_recipients(&message.recipients) {
        builder = builder.to(mailbox("", &recipient)?);
    }
    for recipient in split_recipients(&message.cc) {
        builder = builder.cc(mailbox("", &recipient)?);
    }
    for recipient in split_recipients(&message.bcc) {
        builder = builder.bcc(mailbox("", &recipient)?);
    }
    Ok(builder)
}

pub fn verify_credentials(account: &Account, secret: &AccountSecret) -> Result<(), MailError> {
    let mailer = authenticated_transport(account, secret)?;
    match mailer.test_connection() {
        Ok(true) => Ok(()),
        Ok(false) => Err(MailError::Smtp(
            "SMTP 连接建立后未通过 NOOP 验证。".to_string(),
        )),
        Err(error) => Err(MailError::Smtp(format!("SMTP 登录验证失败：{error}"))),
    }
}

pub(crate) fn authenticated_transport(
    account: &Account,
    secret: &AccountSecret,
) -> Result<SmtpTransport, MailError> {
    let (host, port) = parse_smtp_endpoint(&account.smtp_host)?;
    let mut mailer_builder = smtp_transport(&host, port)?.timeout(Some(Duration::from_secs(20)));
    match secret {
        AccountSecret::Password(password) => {
            mailer_builder = mailer_builder.credentials(Credentials::new(
                account.email.clone(),
                password.to_string(),
            ));
        }
        AccountSecret::OAuth2(bundle) => {
            mailer_builder = mailer_builder
                .credentials(Credentials::new(
                    account.email.clone(),
                    bundle.access_token.clone(),
                ))
                .authentication(vec![Mechanism::Xoauth2]);
        }
    }
    Ok(mailer_builder.build())
}

fn build_email(
    builder: lettre::message::MessageBuilder,
    message: &OutboundMessage,
    mut attachment_bytes: Option<Vec<Vec<u8>>>,
) -> Result<Message, MailError> {
    let html_present = !message.html_body.trim().is_empty();
    let html_uses_cid = html_present && message.html_body.to_ascii_lowercase().contains("cid:");
    let body_part = build_body_part(message, html_uses_cid, &mut attachment_bytes)?;
    let regular_attachments = message
        .attachments
        .iter()
        .enumerate()
        .filter(|(_, attachment)| !is_inline_attachment(attachment, html_uses_cid))
        .collect::<Vec<_>>();
    if regular_attachments.is_empty() {
        return if !html_present {
            builder
                .header(ContentType::TEXT_PLAIN)
                .body(message.body.clone())
                .map_err(|error| MailError::Smtp(format!("邮件构建失败：{error}")))
        } else {
            builder
                .multipart(body_part)
                .map_err(|error| MailError::Smtp(format!("邮件构建失败：{error}")))
        };
    }

    let mut multipart = MultiPart::mixed().multipart(body_part);
    for (index, attachment) in regular_attachments {
        multipart = multipart.singlepart(attachment_part(
            attachment,
            attachment_bytes_for(attachment, &mut attachment_bytes, index)?,
        )?);
    }
    builder
        .multipart(multipart)
        .map_err(|error| MailError::Smtp(format!("邮件构建失败：{error}")))
}

fn is_inline_attachment(attachment: &Attachment, html_uses_cid: bool) -> bool {
    html_uses_cid && attachment.is_inline && !attachment.content_id.trim().is_empty()
}

fn rich_body_with_original_quote(message: &OutboundMessage) -> String {
    // The editor keeps its rich text editable and the generated original in
    // the plain body. Reassemble them only in the MIME sent or saved remotely.
    const MARKER: &str = "---- 原始邮件 ----";
    let mut html = message.html_body.clone();
    let Some(rest) = message
        .body
        .match_indices(MARKER)
        .find_map(|(index, marker)| {
            let lead = &message.body[..index];
            let rest = &message.body[index + marker.len()..];
            ((lead.is_empty() || lead.ends_with('\n')) && rest.starts_with("\n发件人："))
                .then_some(rest)
        })
    else {
        return html;
    };
    let Some((headers, quoted)) = rest.trim_start().split_once("\n\n") else {
        return html;
    };
    if !quoted.starts_with('>') {
        return html;
    }
    let mut quote = String::from("<blockquote>");
    quote.push_str(MARKER);
    // A local signature can follow the quoted lines in the persisted plain
    // body. Its rich version is already in html.
    let quoted_lines = quoted
        .lines()
        .take_while(|line| line.starts_with('>'))
        .map(|line| line.strip_prefix("> ").unwrap_or(line));
    for line in headers
        .lines()
        .chain(std::iter::once(""))
        .chain(quoted_lines)
    {
        quote.push_str("<br>");
        quote.push_str(&ammonia::clean_text(line));
    }
    quote.push_str("</blockquote>");
    if !html.contains(&quote) {
        html.push_str(&quote);
    }
    html
}

fn build_body_part(
    message: &OutboundMessage,
    html_uses_cid: bool,
    attachment_bytes: &mut Option<Vec<Vec<u8>>>,
) -> Result<MultiPart, MailError> {
    let alternative = if message.html_body.trim().is_empty() {
        MultiPart::alternative().singlepart(SinglePart::plain(message.body.clone()))
    } else {
        MultiPart::alternative()
            .singlepart(SinglePart::plain(message.body.clone()))
            .singlepart(SinglePart::html(rich_body_with_original_quote(message)))
    };
    let inline_attachments = message
        .attachments
        .iter()
        .enumerate()
        .filter(|(_, attachment)| is_inline_attachment(attachment, html_uses_cid))
        .collect::<Vec<_>>();
    if inline_attachments.is_empty() {
        return Ok(alternative);
    }

    let mut related = MultiPart::related().multipart(alternative);
    for (index, attachment) in inline_attachments {
        related = related.singlepart(inline_attachment_part(
            attachment,
            attachment_bytes_for(attachment, attachment_bytes, index)?,
        )?);
    }
    Ok(related)
}

fn inline_attachment_part(
    attachment: &Attachment,
    bytes: Vec<u8>,
) -> Result<SinglePart, MailError> {
    let content_type = ContentType::parse(&attachment.mime_type)
        .unwrap_or(ContentType::parse("application/octet-stream").expect("valid fallback MIME"));
    Ok(SinglePart::builder()
        .header(content_type)
        .header(ContentId::from(format!(
            "<{}>",
            attachment.content_id.trim()
        )))
        .body(bytes))
}

fn attachment_part(attachment: &Attachment, bytes: Vec<u8>) -> Result<SinglePart, MailError> {
    let content_type = ContentType::parse(&attachment.mime_type)
        .unwrap_or(ContentType::parse("application/octet-stream").expect("valid fallback MIME"));
    Ok(lettre::message::Attachment::new(attachment.filename.clone()).body(bytes, content_type))
}

fn attachment_bytes_for(
    attachment: &Attachment,
    provided: &mut Option<Vec<Vec<u8>>>,
    index: usize,
) -> Result<Vec<u8>, MailError> {
    match provided {
        Some(bytes) => bytes.get_mut(index).map(std::mem::take).ok_or_else(|| {
            MailError::Smtp("附件验证结果与邮件附件数量不一致，已拒绝发送。".to_string())
        }),
        None => read_attachment_bytes(attachment),
    }
}

/// 读取发件附件前的最终校验：canonicalize 解析符号链接，要求仍是常规文件且
/// 大小与预期一致（拦截授权后到读取之间的 symlink/文件替换 TOCTOU）。
fn read_attachment_bytes(attachment: &Attachment) -> Result<Vec<u8>, MailError> {
    let path = &attachment.local_path;
    if path.trim().is_empty() {
        return Err(MailError::Smtp(format!(
            "附件缺少本地路径，无法发送：{}",
            attachment.filename
        )));
    }
    let canonical = std::fs::canonicalize(path)
        .map_err(|error| MailError::Smtp(format!("附件路径无法解析 {path}：{error}")))?;
    let metadata = std::fs::metadata(&canonical)
        .map_err(|error| MailError::Smtp(format!("附件元数据读取失败 {path}：{error}")))?;
    if !metadata.is_file() {
        return Err(MailError::Smtp(format!(
            "附件不再是常规文件，已拒绝发送：{path}"
        )));
    }
    let size = metadata.len().min(i64::MAX as u64) as i64;
    // 无论声明大小是否为 0 都必须与实际一致：不允许用 size_bytes=0 跳过大小校验。
    if size != attachment.size_bytes {
        return Err(MailError::Smtp(format!(
            "附件大小与预期不一致（{size} 字节 ≠ {} 字节），可能已被替换，已拒绝发送：{path}",
            attachment.size_bytes
        )));
    }
    fs::read(&canonical).map_err(|error| MailError::Smtp(format!("读取附件失败 {path}：{error}")))
}

fn smtp_transport(host: &str, port: u16) -> Result<SmtpTransportBuilder, MailError> {
    match port {
        465 => SmtpTransport::relay(host),
        587 => SmtpTransport::starttls_relay(host),
        _ => SmtpTransport::starttls_relay(host).map(|builder| builder.port(port)),
    }
    .map_err(|error| MailError::Smtp(format!("SMTP 连接配置失败：{error}")))
}

fn mailbox(name: &str, email: &str) -> Result<Mailbox, MailError> {
    let trimmed_email = email.trim();
    let bare_mailbox = || {
        trimmed_email
            .parse::<Mailbox>()
            .map_err(|error| MailError::Smtp(format!("邮箱地址无效 {trimmed_email}：{error}")))
    };
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() || trimmed_name.eq_ignore_ascii_case(trimmed_email) {
        return bare_mailbox();
    }

    let safe_name = trimmed_name
        .chars()
        .filter(|character| !matches!(character, '\r' | '\n' | '<' | '>'))
        .collect::<String>()
        .trim()
        .to_string();
    if safe_name.is_empty() || safe_name.eq_ignore_ascii_case(trimmed_email) {
        return bare_mailbox();
    }

    match format!("{safe_name} <{trimmed_email}>").parse::<Mailbox>() {
        Ok(mailbox) => Ok(mailbox),
        Err(_) => bare_mailbox(),
    }
}

fn split_recipients(value: &str) -> Vec<String> {
    let mut quoted = false;
    let mut escaped = false;
    value
        .split(|character| {
            if escaped {
                escaped = false;
            } else if quoted && character == '\\' {
                escaped = true;
            } else if character == '"' {
                quoted = !quoted;
            } else if !quoted && matches!(character, ',' | ';' | '，' | '；' | '\r' | '\n' | '\t')
            {
                return true;
            }
            false
        })
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn normalized_thread_header(value: &str, name: &str) -> Result<Option<String>, MailError> {
    if value.contains(['\r', '\n']) {
        return Err(MailError::Smtp(format!("{name} 邮件头包含非法换行。")));
    }
    let normalized = value.split_whitespace().collect::<Vec<_>>().join(" ");
    Ok((!normalized.is_empty()).then_some(normalized))
}

fn parse_smtp_endpoint(configured: &str) -> Result<(String, u16), MailError> {
    let trimmed = configured.trim();
    if trimmed.is_empty() {
        return Err(MailError::Smtp("未配置 SMTP 服务器。".to_string()));
    }
    if let Some((host, port)) = trimmed.rsplit_once(':') {
        let parsed_port = port
            .parse::<u16>()
            .map_err(|_| MailError::Smtp("SMTP 端口格式无效，应为 1-65535。".to_string()))?;
        Ok((host.trim().to_string(), parsed_port))
    } else {
        Ok((trimmed.to_string(), 465))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[derive(Default)]
    struct CapturingTransport(std::cell::RefCell<Vec<u8>>);

    impl Transport for CapturingTransport {
        type Ok = ();
        type Error = lettre::transport::smtp::Error;

        fn send(&self, _message: &Message) -> Result<(), Self::Error> {
            panic!("不得再次调用会重新序列化整封邮件的 Transport::send");
        }

        fn send_raw(
            &self,
            _envelope: &lettre::address::Envelope,
            raw: &[u8],
        ) -> Result<(), Self::Error> {
            self.0.replace(raw.to_vec());
            Ok(())
        }
    }

    fn binary_attachment_message(payload: &[u8]) -> OutboundMessage {
        OutboundMessage {
            message_id_header: String::new(),
            id: 90,
            account_id: 1,
            sender_name: "Sender".into(),
            sender_email: "sender@example.com".into(),
            reply_to: String::new(),
            recipients: "recipient@example.com".into(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Binary MIME integrity".into(),
            body: "Body".into(),
            html_body: String::new(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: vec![Attachment {
                id: 1,
                message_id: 90,
                filename: "合同附件.bin".into(),
                mime_type: "application/octet-stream".into(),
                size_bytes: payload.len() as i64,
                is_downloaded: true,
                local_path: "/must-not-be-read".into(),
                content_id: String::new(),
                is_inline: false,
            }],
        }
    }

    #[test]
    fn sends_and_archives_identical_mime_with_complete_binary_attachment() {
        let payload = (0..(2 * 1024 * 1024 + 17))
            .map(|index| (index % 256) as u8)
            .collect::<Vec<_>>();
        let message = binary_attachment_message(&payload);
        let email = build_outbound_email(&message, Some(vec![payload.clone()])).unwrap();
        let transport = CapturingTransport::default();
        let archived = send_prepared_email(&transport, email).unwrap();
        assert_eq!(
            archived,
            *transport.0.borrow(),
            "发送与留档使用同一份原始 MIME"
        );
        let parsed = mail_parser::MessageParser::default()
            .parse(&archived)
            .unwrap();
        let attachments = parsed.attachments().collect::<Vec<_>>();
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].contents(), payload);
    }

    #[test]
    fn refuses_missing_truncated_or_nameless_attachment_before_transport() {
        let mut message = binary_attachment_message(b"complete");
        assert!(build_outbound_email(&message, Some(Vec::new())).is_err());
        assert!(build_outbound_email(&message, Some(vec![b"short".to_vec()])).is_err());
        message.attachments[0].filename.clear();
        assert!(build_outbound_email(&message, Some(vec![b"complete".to_vec()])).is_err());
    }

    #[test]
    fn owned_attachment_bytes_preserve_regular_and_inline_parts_in_any_order() {
        let mut message = binary_attachment_message(b"regular");
        message.html_body = "<p>Body<img src=\"cid:inline-image\"></p>".into();
        let mut inline = message.attachments[0].clone();
        inline.id = 2;
        inline.filename = "image.png".into();
        inline.mime_type = "image/png".into();
        inline.size_bytes = 6;
        inline.is_inline = true;
        inline.content_id = "inline-image".into();
        message.attachments.push(inline);
        let raw = render_outbound_with_attachment_bytes(
            &message,
            vec![b"regular".to_vec(), b"inline".to_vec()],
        )
        .unwrap();
        let parsed = mail_parser::MessageParser::default().parse(&raw).unwrap();
        let attachments = parsed.attachments().collect::<Vec<_>>();
        assert_eq!(attachments.len(), 2);
        assert!(attachments.iter().any(|part| part.contents() == b"regular"));
        assert!(attachments.iter().any(|part| part.contents() == b"inline"));
    }

    #[test]
    fn splits_recipient_lists() {
        assert_eq!(
            split_recipients("a@example.com, b@example.com; c@example.com"),
            vec!["a@example.com", "b@example.com", "c@example.com"]
        );
    }

    #[test]
    fn preserves_quoted_display_names_in_the_smtp_envelope() {
        let mut message = binary_attachment_message(b"");
        message.attachments.clear();
        message.recipients = r#""Doe, Jane" <jane@example.com>, lead@example.com"#.into();
        message.cc = r#""Lee \"Sam\"；Junior" <lee@example.com>"#.into();
        let email = build_outbound_email(&message, None).unwrap();
        let addresses: Vec<_> = email
            .envelope()
            .to()
            .iter()
            .map(ToString::to_string)
            .collect();
        assert_eq!(
            addresses,
            ["jane@example.com", "lead@example.com", "lee@example.com"]
        );
    }

    #[test]
    fn parses_smtp_endpoint_defaults_to_tls_port() {
        assert_eq!(
            parse_smtp_endpoint("smtp.example.com").unwrap(),
            ("smtp.example.com".to_string(), 465)
        );
        assert_eq!(
            parse_smtp_endpoint("smtp.example.com:587").unwrap(),
            ("smtp.example.com".to_string(), 587)
        );
    }

    #[test]
    fn mailbox_uses_bare_address_when_name_matches_email() {
        let parsed = mailbox("13658499022@163.com", "13658499022@163.com").unwrap();

        assert_eq!(parsed.email.to_string(), "13658499022@163.com");
        assert!(parsed.name.is_none());
    }

    #[test]
    fn mailbox_falls_back_to_bare_address_for_unsafe_display_name() {
        let parsed = mailbox("Me <old@example.com>", "me@example.com").unwrap();

        assert_eq!(parsed.email.to_string(), "me@example.com");
    }

    #[test]
    fn xoauth2_mechanism_uses_access_token_as_secret() {
        let credentials = Credentials::new("me@example.com".to_string(), "access-123".to_string());
        let response = Mechanism::Xoauth2.response(&credentials, None).unwrap();
        assert_eq!(
            response,
            "user=me@example.com\x01auth=Bearer access-123\x01\x01"
        );
    }

    #[test]
    fn builds_multipart_email_with_local_attachments() {
        let path = std::env::temp_dir().join(format!(
            "better-email-smtp-attachment-{}-{}.txt",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::write(&path, b"attachment body").unwrap();

        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 7,
            account_id: 1,
            sender_name: "Me".to_string(),
            sender_email: "me@example.com".to_string(),
            reply_to: String::new(),
            recipients: "friend@example.com".to_string(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Attachment".to_string(),
            body: "Body".to_string(),
            html_body: String::new(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: vec![Attachment {
                id: 1,
                message_id: 7,
                filename: "notes.txt".to_string(),
                mime_type: "text/plain".to_string(),
                size_bytes: 15,
                is_downloaded: true,
                local_path: path.to_string_lossy().to_string(),
                content_id: String::new(),
                is_inline: false,
            }],
        };
        let email = build_email(
            Message::builder()
                .from(mailbox("Me", "me@example.com").unwrap())
                .to(mailbox("", "friend@example.com").unwrap())
                .subject("Attachment"),
            &message,
            None,
        )
        .unwrap();
        let rendered = String::from_utf8_lossy(&email.formatted()).to_string();

        assert!(rendered.contains("multipart/mixed"));
        assert!(rendered.contains("notes.txt"));
        assert!(rendered.contains("attachment body"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn builds_multipart_alternative_for_html_body() {
        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 9,
            account_id: 1,
            sender_name: "Me".to_string(),
            sender_email: "me@example.com".to_string(),
            reply_to: String::new(),
            recipients: "friend@example.com".to_string(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Rich text".to_string(),
            body: "Hello rich text".to_string(),
            html_body: "<p><strong>Hello rich text</strong></p>".to_string(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: Vec::new(),
        };
        let email = build_email(
            Message::builder()
                .from(mailbox("Me", "me@example.com").unwrap())
                .to(mailbox("", "friend@example.com").unwrap())
                .subject("Rich text"),
            &message,
            None,
        )
        .unwrap();
        let rendered = String::from_utf8_lossy(&email.formatted()).to_string();

        assert!(rendered.contains("multipart/alternative"));
        assert!(rendered.contains("text/plain"));
        assert!(rendered.contains("text/html"));
        assert!(rendered.contains("<strong>Hello rich text</strong>"));
    }

    #[test]
    fn rich_replies_and_forwards_deliver_the_original_once_in_both_mime_parts() {
        let mut message = binary_attachment_message(b"");
        message.attachments.clear();
        message.body = "跟进\n\n---- 原始邮件 ----\n发件人：Ada <ada@example.com>\n时间：今天\n主题：进展\n\n> 原文 <draft>\n> 第二行\n\nSignature".into();
        message.html_body = "<strong>跟进</strong><br>Signature".into();
        let render_html = |message: &OutboundMessage| {
            let raw = render_outbound(message).unwrap();
            let parsed = mail_parser::MessageParser::default().parse(&raw).unwrap();
            assert!(parsed.body_text(0).unwrap().contains("原文 <draft>"));
            parsed.body_html(0).unwrap().into_owned()
        };
        let html = render_html(&message);
        assert!(html.contains("<strong>跟进</strong>"));
        assert!(html.contains("&lt;draft&gt;<br>第二行"));
        assert_eq!(html.matches("原始邮件").count(), 1);
        assert_eq!(html.matches("Signature").count(), 1);
        message.html_body = html.clone();
        assert_eq!(render_html(&message), html);

        // Mentioning the separator in the editable reply must not hide the actual original.
        message.body.insert_str(0, "标记为 ---- 原始邮件 ----\n");
        message.html_body = "<p>标记为 ---- 原始邮件 ----</p>".into();
        assert!(render_html(&message).contains("&lt;draft&gt;<br>第二行"));
    }

    #[test]
    fn rendered_outbound_uses_stable_message_id() {
        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 42,
            account_id: 7,
            sender_name: "Me".to_string(),
            sender_email: "me@example.com".to_string(),
            reply_to: String::new(),
            recipients: "friend@example.com".to_string(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Stable id".to_string(),
            body: "Body".to_string(),
            html_body: String::new(),
            in_reply_to_header: "<parent@example.com>".to_string(),
            references_header: "<root@example.com> <parent@example.com>".to_string(),
            attachments: Vec::new(),
        };
        let rendered = String::from_utf8(render_outbound(&message).unwrap()).unwrap();

        assert_eq!(
            outbound_message_id(&message),
            "<better-email-7-42@better-email.local>"
        );
        assert!(rendered.contains("Message-ID: <better-email-7-42@better-email.local>"));
        assert!(rendered.contains("In-Reply-To: <parent@example.com>"));
        assert!(rendered.contains("References: <root@example.com> <parent@example.com>"));
    }

    #[test]
    fn wraps_html_alternative_inside_mixed_when_attachments_exist() {
        let path = std::env::temp_dir().join(format!(
            "better-email-smtp-rich-attachment-{}-{}.txt",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::write(&path, b"rich attachment").unwrap();

        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 10,
            account_id: 1,
            sender_name: "Me".to_string(),
            sender_email: "me@example.com".to_string(),
            reply_to: String::new(),
            recipients: "friend@example.com".to_string(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Rich attachment".to_string(),
            body: "Hello rich attachment".to_string(),
            html_body: "<p><em>Hello rich attachment</em></p>".to_string(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: vec![Attachment {
                id: 2,
                message_id: 10,
                filename: "rich-notes.txt".to_string(),
                mime_type: "text/plain".to_string(),
                size_bytes: 15,
                is_downloaded: true,
                local_path: path.to_string_lossy().to_string(),
                content_id: String::new(),
                is_inline: false,
            }],
        };
        let email = build_email(
            Message::builder()
                .from(mailbox("Me", "me@example.com").unwrap())
                .to(mailbox("", "friend@example.com").unwrap())
                .subject("Rich attachment"),
            &message,
            None,
        )
        .unwrap();
        let rendered = String::from_utf8_lossy(&email.formatted()).to_string();

        assert!(rendered.contains("multipart/mixed"));
        assert!(rendered.contains("multipart/alternative"));
        assert!(rendered.contains("text/html"));
        assert!(rendered.contains("rich-notes.txt"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn builds_multipart_related_for_inline_cid_images() {
        let path = std::env::temp_dir().join(format!(
            "better-email-smtp-inline-{}-{}.png",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::write(&path, b"fake png bytes").unwrap();

        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 11,
            account_id: 1,
            sender_name: "Me".to_string(),
            sender_email: "me@example.com".to_string(),
            reply_to: String::new(),
            recipients: "friend@example.com".to_string(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Inline image".to_string(),
            body: "See the image".to_string(),
            html_body: "<p>See the image</p><img src=\"cid:inline-1@better-email.local\">"
                .to_string(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: vec![
                Attachment {
                    id: 1,
                    message_id: 11,
                    filename: "inline.png".to_string(),
                    mime_type: "image/png".to_string(),
                    size_bytes: 14,
                    is_downloaded: true,
                    local_path: path.to_string_lossy().to_string(),
                    content_id: "inline-1@better-email.local".to_string(),
                    is_inline: true,
                },
                Attachment {
                    id: 2,
                    message_id: 11,
                    filename: "notes.txt".to_string(),
                    mime_type: "text/plain".to_string(),
                    size_bytes: 14,
                    is_downloaded: true,
                    local_path: path.to_string_lossy().to_string(),
                    content_id: String::new(),
                    is_inline: false,
                },
            ],
        };
        let email = build_email(
            Message::builder()
                .from(mailbox("Me", "me@example.com").unwrap())
                .to(mailbox("", "friend@example.com").unwrap())
                .subject("Inline image"),
            &message,
            None,
        )
        .unwrap();
        let rendered = String::from_utf8_lossy(&email.formatted()).to_string();

        assert!(rendered.contains("multipart/related"));
        assert!(rendered.contains("multipart/alternative"));
        assert!(rendered.contains("multipart/mixed"));
        assert!(rendered.contains("Content-ID: <inline-1@better-email.local>"));
        assert!(rendered.contains("cid:inline-1@better-email.local"));
        assert!(rendered.contains("notes.txt"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn inline_attachment_without_cid_reference_stays_regular() {
        let path = std::env::temp_dir().join(format!(
            "better-email-smtp-inline-plain-{}-{}.png",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::write(&path, b"fake png bytes").unwrap();

        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 12,
            account_id: 1,
            sender_name: "Me".to_string(),
            sender_email: "me@example.com".to_string(),
            reply_to: String::new(),
            recipients: "friend@example.com".to_string(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Inline unused".to_string(),
            body: "No images".to_string(),
            html_body: "<p>No images</p>".to_string(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: vec![Attachment {
                id: 3,
                message_id: 12,
                filename: "unused.png".to_string(),
                mime_type: "image/png".to_string(),
                size_bytes: 14,
                is_downloaded: true,
                local_path: path.to_string_lossy().to_string(),
                content_id: "unused@better-email.local".to_string(),
                is_inline: true,
            }],
        };
        let email = build_email(
            Message::builder()
                .from(mailbox("Me", "me@example.com").unwrap())
                .to(mailbox("", "friend@example.com").unwrap())
                .subject("Inline unused"),
            &message,
            None,
        )
        .unwrap();
        let rendered = String::from_utf8_lossy(&email.formatted()).to_string();

        assert!(!rendered.contains("multipart/related"));
        assert!(rendered.contains("multipart/alternative"));
        assert!(rendered.contains("multipart/mixed"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn rejects_attachment_without_local_path_before_smtp_send() {
        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 8,
            account_id: 1,
            sender_name: "Me".to_string(),
            sender_email: "me@example.com".to_string(),
            reply_to: String::new(),
            recipients: "friend@example.com".to_string(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Missing attachment".to_string(),
            body: "Body".to_string(),
            html_body: String::new(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: vec![Attachment {
                id: 1,
                message_id: 8,
                filename: "missing.pdf".to_string(),
                mime_type: "application/pdf".to_string(),
                size_bytes: 42,
                is_downloaded: false,
                local_path: String::new(),
                content_id: String::new(),
                is_inline: false,
            }],
        };
        let error = build_email(
            Message::builder()
                .from(mailbox("Me", "me@example.com").unwrap())
                .to(mailbox("", "friend@example.com").unwrap())
                .subject("Missing attachment"),
            &message,
            None,
        )
        .unwrap_err()
        .to_string();

        assert!(error.contains("附件缺少本地路径"));
        assert!(error.contains("missing.pdf"));
    }

    fn verified_fixture(payload: &[u8]) -> (VerifiedAttachmentFile, PathBuf) {
        let path = std::env::temp_dir().join(format!(
            "better-email-stream-attachment-{}-{}.bin",
            std::process::id(),
            uuid::Uuid::new_v4().simple()
        ));
        fs::write(&path, payload).unwrap();
        let file = File::open(&path).unwrap();
        let mut detector = AttachmentEncodingDetector::new();
        detector.update(payload);
        let digest = Sha256::digest(payload)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        (
            VerifiedAttachmentFile {
                file,
                size_bytes: payload.len() as i64,
                digest,
                encoding: detector.finish(),
            },
            path,
        )
    }

    fn read_spool(spool: &OutboundSpool) -> Vec<u8> {
        let mut reader = spool.open_reader().unwrap();
        let mut raw = Vec::new();
        reader.read_to_end(&mut raw).unwrap();
        assert_eq!(raw.len() as u64, spool.len());
        raw
    }

    #[test]
    fn spooled_mime_preserves_large_binary_attachment_across_stream_buffers() {
        let payload = (0..(2 * 1024 * 1024 + 17))
            .map(|index| (index % 256) as u8)
            .collect::<Vec<_>>();
        let message = binary_attachment_message(&payload);
        let (verified_file, path) = verified_fixture(&payload);
        assert_eq!(verified_file.encoding, AttachmentEncoding::Base64);
        let mut files = vec![verified_file];
        let spool = spool_outbound_mime(&message, &mut files).unwrap();
        let raw = read_spool(&spool);
        let parsed = mail_parser::MessageParser::default().parse(&raw).unwrap();
        let attachments = parsed.attachments().collect::<Vec<_>>();
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].contents(), payload);
        assert!(!String::from_utf8_lossy(&raw).contains("BETTER_EMAIL_MIME_SPOOL_"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn spooled_mime_maps_inline_and_regular_attachments_to_their_own_markers() {
        let regular = b"regular-part-content";
        let inline = b"fake png inline bytes";
        let mut message = binary_attachment_message(regular);
        message.html_body = "<p>Body<img src=\"cid:inline-image\"></p>".into();
        let mut inline_attachment = message.attachments[0].clone();
        inline_attachment.id = 2;
        inline_attachment.filename = "image.png".into();
        inline_attachment.mime_type = "image/png".into();
        inline_attachment.size_bytes = inline.len() as i64;
        inline_attachment.is_inline = true;
        inline_attachment.content_id = "inline-image".into();
        message.attachments.push(inline_attachment);
        let (regular_file, regular_path) = verified_fixture(regular);
        let (inline_file, inline_path) = verified_fixture(inline);
        let mut files = vec![regular_file, inline_file];
        let spool = spool_outbound_mime(&message, &mut files).unwrap();
        let raw = read_spool(&spool);
        let parsed = mail_parser::MessageParser::default().parse(&raw).unwrap();
        let attachments = parsed.attachments().collect::<Vec<_>>();
        assert_eq!(attachments.len(), 2);
        assert!(attachments.iter().any(|part| part.contents() == regular));
        assert!(attachments.iter().any(|part| part.contents() == inline));
        let _ = fs::remove_file(regular_path);
        let _ = fs::remove_file(inline_path);
    }

    #[test]
    fn spooled_mime_keeps_short_ascii_attachment_as_plain_seven_bit() {
        let payload = b"attachment body";
        let message = binary_attachment_message(payload);
        let (verified_file, path) = verified_fixture(payload);
        assert_eq!(verified_file.encoding, AttachmentEncoding::SevenBit);
        let mut files = vec![verified_file];
        let spool = spool_outbound_mime(&message, &mut files).unwrap();
        let raw = read_spool(&spool);
        let rendered = String::from_utf8(raw.clone()).unwrap();
        assert!(rendered.contains("attachment body"));
        let parsed = mail_parser::MessageParser::default().parse(&raw).unwrap();
        assert_eq!(parsed.attachments().next().unwrap().contents(), payload);
        let _ = fs::remove_file(path);
    }

    #[test]
    fn spooled_mime_rejects_in_place_attachment_change_after_verification() {
        let payload = b"safe-content";
        let message = binary_attachment_message(payload);
        let (verified_file, path) = verified_fixture(payload);
        fs::write(&path, b"evil-content").unwrap();
        let mut files = vec![verified_file];
        let error = spool_outbound_mime(&message, &mut files)
            .err()
            .expect("tampered attachment must be rejected")
            .to_string();
        assert!(error.contains("摘要不一致"), "{error}");
        let _ = fs::remove_file(path);
    }
}

#[cfg(test)]
pub(crate) mod delivery_outcome_tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    fn send_progress_to_local_server(
        response: Option<&'static str>,
    ) -> (Result<(), MailError>, Vec<UploadProgress>, String) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let (waiting_tx, waiting_rx) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            socket.write_all(b"220 test ESMTP\r\n").unwrap();
            let mut data = String::new();
            let mut in_data = false;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    break;
                }
                if in_data {
                    if line == ".\r\n" {
                        assert!(
                            waiting_rx.recv_timeout(Duration::from_secs(3)).is_ok(),
                            "client must report waiting before server reply"
                        );
                        if let Some(reply) = response {
                            socket.write_all(reply.as_bytes()).unwrap();
                        }
                        break;
                    }
                    data.push_str(&line);
                } else if line.starts_with("EHLO") {
                    socket.write_all(b"250 test\r\n").unwrap();
                } else if line.starts_with("DATA") {
                    in_data = true;
                    socket.write_all(b"354 continue\r\n").unwrap();
                } else {
                    socket.write_all(b"250 OK\r\n").unwrap();
                }
            }
            data
        });
        let connection = SmtpConnection::connect(
            address,
            Some(Duration::from_secs(5)),
            &ClientId::default(),
            None,
            None,
        )
        .unwrap();
        let envelope = lettre::address::Envelope::new(
            Some("sender@example.com".parse().unwrap()),
            vec!["recipient@example.com".parse().unwrap()],
        )
        .unwrap();
        let raw = format!("{}\r\n.dot-stuffed\r\n", "a".repeat(150_000));
        let mut spool_file = tempfile::tempfile().unwrap();
        spool_file.write_all(raw.as_bytes()).unwrap();
        let spool = OutboundSpool {
            file: spool_file,
            len: raw.len() as u64,
            is_ascii: raw.is_ascii(),
            envelope,
        };
        let mut transport = ProgressTransport { connection };
        let mut events = Vec::new();
        let result = transport.send_spooled(&spool, &mut |event| {
            events.push(event);
            if matches!(event, UploadProgress::AwaitingConfirmation { .. }) {
                waiting_tx.send(()).unwrap();
            }
        });
        drop(transport);
        let data = server.join().unwrap();
        (result, events, data)
    }

    #[test]
    fn progress_counts_written_mime_and_waits_for_smtp_confirmation() {
        let (result, events, data) = send_progress_to_local_server(Some("250 accepted\r\n"));
        assert!(result.is_ok());
        let writes: Vec<_> = events
            .iter()
            .filter_map(|event| match event {
                UploadProgress::Writing { written, total } => Some((*written, *total)),
                _ => None,
            })
            .collect();
        assert!(writes.len() >= 4);
        assert_eq!(writes[0].0, 0);
        assert!(writes.windows(2).all(|window| window[0].0 < window[1].0));
        assert_eq!(writes.last().unwrap().0, writes.last().unwrap().1);
        assert!(matches!(
            events.last(),
            Some(UploadProgress::AwaitingConfirmation { .. })
        ));
        assert!(data.contains("\r\n..dot-stuffed\r\n"));
    }

    #[test]
    fn uploaded_bytes_do_not_imply_delivery_when_server_rejects_or_disconnects() {
        let (rejected, events, _) = send_progress_to_local_server(Some("550 rejected\r\n"));
        assert!(matches!(rejected, Err(MailError::SmtpPermanent(_))));
        assert!(matches!(
            events.last(),
            Some(UploadProgress::AwaitingConfirmation { .. })
        ));
        let (disconnected, _, _) = send_progress_to_local_server(None);
        assert!(matches!(
            disconnected,
            Err(MailError::SmtpOutcomeUnknown(_))
        ));
    }

    #[test]
    fn truncated_spool_aborts_data_without_sending_acceptance_terminator() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            socket.write_all(b"220 test ESMTP\r\n").unwrap();
            let mut in_data = false;
            let mut accepted = false;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    break;
                }
                if in_data {
                    if line == ".\r\n" {
                        accepted = true;
                        break;
                    }
                } else if line.starts_with("EHLO") {
                    socket.write_all(b"250 test\r\n").unwrap();
                } else if line.starts_with("DATA") {
                    in_data = true;
                    socket.write_all(b"354 continue\r\n").unwrap();
                } else {
                    socket.write_all(b"250 OK\r\n").unwrap();
                }
            }
            accepted
        });
        let mut spool_file = tempfile::tempfile().unwrap();
        spool_file.write_all(b"truncated").unwrap();
        let envelope = lettre::address::Envelope::new(
            Some("sender@example.com".parse().unwrap()),
            vec!["recipient@example.com".parse().unwrap()],
        )
        .unwrap();
        let spool = OutboundSpool {
            file: spool_file,
            len: 200_000,
            is_ascii: true,
            envelope,
        };
        let connection = SmtpConnection::connect(
            address,
            Some(Duration::from_secs(5)),
            &ClientId::default(),
            None,
            None,
        )
        .unwrap();
        let mut transport = ProgressTransport { connection };
        let error = transport
            .send_spooled(&spool, &mut |_| {})
            .expect_err("truncated spool must fail");
        assert!(matches!(error, MailError::Smtp(_)));
        assert!(error.to_string().contains("邮件未提交"));
        drop(transport);
        assert!(
            !server.join().unwrap(),
            "server must never receive DATA terminator"
        );
    }

    #[test]
    fn disconnect_before_data_is_safe_to_retry_and_reports_no_upload() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            socket.write_all(b"220 test ESMTP\r\n").unwrap();
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with("EHLO"));
            socket.write_all(b"250 test\r\n").unwrap();
            line.clear();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with("MAIL FROM"));
        });
        let mut connection = SmtpConnection::connect(
            address,
            Some(Duration::from_secs(5)),
            &ClientId::default(),
            None,
            None,
        )
        .unwrap();
        let envelope = lettre::address::Envelope::new(
            Some("sender@example.com".parse().unwrap()),
            vec!["recipient@example.com".parse().unwrap()],
        )
        .unwrap();
        let mut events = Vec::new();
        let result =
            send_raw_with_progress(&mut connection, &envelope, b"test\r\n", &mut |event| {
                events.push(event)
            });
        server.join().unwrap();
        assert!(matches!(result, Err(MailError::Smtp(_))));
        assert!(events.is_empty());
    }

    fn send_to_local_test_server(
        final_response: Option<&'static str>,
    ) -> Result<Vec<u8>, MailError> {
        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 11,
            account_id: 1,
            sender_name: "Test".into(),
            sender_email: "sender@example.com".into(),
            reply_to: String::new(),
            recipients: "recipient@example.com".into(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Local delivery classification".into(),
            body: "Body".into(),
            html_body: String::new(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: Vec::new(),
        };
        send_to_local_test_server_with_message(message, Vec::new(), final_response).0
    }

    pub(crate) fn send_to_local_test_server_with_message(
        message: OutboundMessage,
        attachment_bytes: Vec<Vec<u8>>,
        final_response: Option<&'static str>,
    ) -> (Result<Vec<u8>, MailError>, usize) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let received_data_bytes = Arc::new(AtomicUsize::new(0));
        let server_received_data_bytes = received_data_bytes.clone();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            socket.write_all(b"220 local-test ESMTP\r\n").unwrap();
            let mut in_data = false;
            let mut data_bytes = 0_usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    break;
                }
                if in_data {
                    if line == ".\r\n" {
                        server_received_data_bytes.store(data_bytes, Ordering::Release);
                        if let Some(response) = final_response {
                            socket.write_all(response.as_bytes()).unwrap();
                        }
                        break;
                    }
                    data_bytes = data_bytes.saturating_add(line.len());
                    continue;
                }
                if line.starts_with("EHLO") || line.starts_with("HELO") {
                    socket.write_all(b"250 local-test\r\n").unwrap();
                } else if line.starts_with("DATA") {
                    in_data = true;
                    socket.write_all(b"354 end with dot\r\n").unwrap();
                } else {
                    socket.write_all(b"250 OK\r\n").unwrap();
                }
            }
        });
        let transport = SmtpTransport::builder_dangerous("127.0.0.1")
            .port(port)
            .timeout(Some(Duration::from_secs(5)))
            .build();
        let result = send_outbound_with_transport(&transport, &message, attachment_bytes);
        drop(transport);
        server.join().unwrap();
        (result, received_data_bytes.load(Ordering::Acquire))
    }

    #[test]
    fn accepted_smtp_data_has_a_confirmed_result() {
        assert!(send_to_local_test_server(Some("250 accepted\r\n")).is_ok());
    }

    #[test]
    fn sends_maximum_supported_attachment_to_local_smtp_server() {
        // 真实走一次本地 SMTP DATA：验证最大受支持附件不会被 MIME 构建或网络写入
        // 截断，并且服务端确实收到了完整邮件数据。
        const MAX_ATTACHMENT_BYTES: usize = 25 * 1024 * 1024;
        let payload = vec![0x5a_u8; MAX_ATTACHMENT_BYTES];
        let message = OutboundMessage {
            message_id_header: String::new(),
            id: 12,
            account_id: 1,
            sender_name: "Test".into(),
            sender_email: "sender@example.com".into(),
            reply_to: String::new(),
            recipients: "recipient@example.com".into(),
            cc: String::new(),
            bcc: String::new(),
            subject: "Maximum attachment".into(),
            body: "Body".into(),
            html_body: String::new(),
            in_reply_to_header: String::new(),
            references_header: String::new(),
            attachments: vec![Attachment {
                id: 1,
                message_id: 12,
                filename: "maximum.bin".into(),
                mime_type: "application/octet-stream".into(),
                size_bytes: MAX_ATTACHMENT_BYTES as i64,
                is_downloaded: true,
                local_path: String::new(),
                content_id: String::new(),
                is_inline: false,
            }],
        };
        let (result, received_data_bytes) = send_to_local_test_server_with_message(
            message,
            vec![payload],
            Some("250 accepted\r\n"),
        );
        let raw = result.expect("maximum attachment accepted by local SMTP server");
        assert!(raw.len() > MAX_ATTACHMENT_BYTES, "MIME 应包含编码与附件头");
        assert!(raw
            .windows(b"maximum.bin".len())
            .any(|window| window == b"maximum.bin"));
        assert!(
            received_data_bytes >= raw.len(),
            "服务端收到的数据不应少于客户端渲染的邮件字节数：received={received_data_bytes} raw={}",
            raw.len()
        );
    }

    #[test]
    fn lost_acknowledgement_is_not_safe_to_automatically_retry() {
        assert!(matches!(
            send_to_local_test_server(None),
            Err(MailError::SmtpOutcomeUnknown(_))
        ));
    }

    #[test]
    fn temporary_rejection_can_retry_but_permanent_rejection_is_blocked() {
        assert!(matches!(
            send_to_local_test_server(Some("451 try later\r\n")),
            Err(MailError::Smtp(_))
        ));
        assert!(matches!(
            send_to_local_test_server(Some("550 rejected\r\n")),
            Err(MailError::SmtpPermanent(_))
        ));
    }

    #[test]
    fn server_size_or_quota_rejection_explains_encoding_and_does_not_auto_retry() {
        let error =
            send_to_local_test_server(Some("552 message exceeds size limit\r\n")).unwrap_err();
        assert!(matches!(error, MailError::SmtpPermanent(_)));
        assert!(error.to_string().contains("附件编码后体积会增大"));
    }

    #[test]
    fn split_recipients_supports_chinese_commas_and_semicolons() {
        assert_eq!(
            split_recipients("alice@example.com， bob@example.com；charlie@example.com,david@example.com; eve@example.com"),
            vec![
                "alice@example.com",
                "bob@example.com",
                "charlie@example.com",
                "david@example.com",
                "eve@example.com"
            ]
        );
    }
}
