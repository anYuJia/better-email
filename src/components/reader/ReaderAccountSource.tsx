export default function ReaderAccountSource({ email }: { email: string }) {
  return <span className="reader-account-source" title={`所属账号：${email}`}>{email}</span>;
}
