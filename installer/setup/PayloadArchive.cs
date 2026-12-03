// installer/setup/PayloadArchive.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Text;

namespace CrimeCodeSetup
{
    internal sealed class SubStream : Stream
    {
        private readonly Stream _inner;
        private readonly long _offset;
        private readonly long _length;
        private long _position;

        public SubStream(Stream inner, long offset, long length)
        {
            _inner = inner;
            _offset = offset;
            _length = length;
            _position = 0;
            _inner.Position = _offset;
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return _length; } }

        public override long Position
        {
            get { return _position; }
            set
            {
                if (value < 0 || value > _length)
                    throw new ArgumentOutOfRangeException("value");
                _position = value;
                _inner.Position = _offset + _position;
            }
        }

        public override void Flush() { }

        public override int Read(byte[] buffer, int offset, int count)
        {
            long remaining = _length - _position;
            if (remaining <= 0) return 0;
            if (count > remaining) count = (int)remaining;
            if (_inner.Position != _offset + _position)
                _inner.Position = _offset + _position;
            int read = _inner.Read(buffer, offset, count);
            _position += read;
            return read;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long target = _position;
            if (origin == SeekOrigin.Begin) target = offset;
            else if (origin == SeekOrigin.Current) target = _position + offset;
            else if (origin == SeekOrigin.End) target = _length + offset;

            if (target < 0 || target > _length)
                throw new IOException("Seek out of range in payload stream.");
            _position = target;
            _inner.Position = _offset + _position;
            return _position;
        }

        public override void SetLength(long value)
        {
            throw new NotSupportedException();
        }

        public override void Write(byte[] buffer, int offset, int count)
        {
            throw new NotSupportedException();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _inner.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    internal static class PayloadArchive
    {
        // 24-byte trailer at EOF: [int64 zipOffset][int64 zipLength][8-byte ASCII "CCSETUP1"]
        public const string Magic = "CCSETUP1";
        public const int FooterSize = 24;

        public static string CurrentExecutablePath()
        {
            return Process.GetCurrentProcess().MainModule.FileName;
        }

        public static bool TryGetEmbeddedRange(string exePath, out long zipOffset, out long zipLength)
        {
            zipOffset = 0;
            zipLength = 0;

            if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath))
                return false;

            using (FileStream fs = new FileStream(exePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                if (fs.Length < FooterSize + 64)
                    return false;

                fs.Position = fs.Length - FooterSize;
                byte[] footer = new byte[FooterSize];
                int read = 0;
                while (read < FooterSize)
                {
                    int n = fs.Read(footer, read, FooterSize - read);
                    if (n <= 0) return false;
                    read += n;
                }

                string magic = Encoding.ASCII.GetString(footer, 16, 8);
                if (!string.Equals(magic, Magic, StringComparison.Ordinal))
                    return false;

                long offset = BitConverter.ToInt64(footer, 0);
                long length = BitConverter.ToInt64(footer, 8);
                if (offset <= 0 || length <= 0 || offset + length + FooterSize > fs.Length)
                    return false;

                zipOffset = offset;
                zipLength = length;
                return true;
            }
        }

        public static Stream OpenPayloadStream(out long compressedSize)
        {
            string exe = CurrentExecutablePath();
            long offset;
            long length;
            if (TryGetEmbeddedRange(exe, out offset, out length))
            {
                compressedSize = length;
                FileStream fs = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                return new SubStream(fs, offset, length);
            }

            string dir = Path.GetDirectoryName(exe) ?? AppDomain.CurrentDomain.BaseDirectory;
            string sidecarZip = Path.Combine(dir, "CrimeCode-Payload.zip");
            if (File.Exists(sidecarZip))
            {
                FileStream fs = new FileStream(sidecarZip, FileMode.Open, FileAccess.Read, FileShare.Read);
                compressedSize = fs.Length;
                return fs;
            }

            throw new FileNotFoundException(
                "Embedded CrimeCode payload archive was not found in setup binary or adjacent CrimeCode-Payload.zip.");
        }

        public static void CopyCleanStubExecutable(string destinationExePath)
        {
            string exe = CurrentExecutablePath();
            long offset;
            long length;
            long stubBytes;

            using (FileStream src = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                stubBytes = TryGetEmbeddedRange(exe, out offset, out length) ? offset : src.Length;
                string parent = Path.GetDirectoryName(destinationExePath);
                if (!string.IsNullOrEmpty(parent))
                    Directory.CreateDirectory(parent);

                using (FileStream dst = new FileStream(destinationExePath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    byte[] buffer = new byte[65536];
                    long remaining = stubBytes;
                    while (remaining > 0)
                    {
                        int chunk = remaining > buffer.Length ? buffer.Length : (int)remaining;
                        int n = src.Read(buffer, 0, chunk);
                        if (n <= 0) break;
                        dst.Write(buffer, 0, n);
                        remaining -= n;
                    }
                }
            }
        }
    }
}
