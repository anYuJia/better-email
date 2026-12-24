# Better Email local patch

Upstream: `imap = 3.0.0-alpha.15` (license files retained).

Only addition: `Session::append_stream`, which implements the same IMAP `APPEND`
command/flags/literal framing as `AppendCmd::finish` but copies the literal from
a `Read` handle in bounded buffers. This lets sent copies and drafts upload from
the native MIME spool file without loading a 100 MB attachment email into memory
a second time. No upstream behavior was otherwise changed.
