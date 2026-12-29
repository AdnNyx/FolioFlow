import tempfile
import unittest
from pathlib import Path

from handlers import ValidationError, dispatch_tool, validate_pdf_header


class TestFastWorkerHandlers(unittest.TestCase):
    def test_validate_pdf_header_rejects_non_pdf(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "fake.pdf"
            bad.write_bytes(b"NOT_A_PDF_FILE")
            with self.assertRaises(ValidationError):
                validate_pdf_header(bad, 1024 * 1024)

    def test_validate_pdf_header_accepts_valid_magic_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            good = Path(tmp) / "ok.pdf"
            good.write_bytes(b"%PDF-1.4\n%%EOF")
            validate_pdf_header(good, 1024 * 1024)

    def test_dispatch_rejects_unknown_tool(self):
        with tempfile.TemporaryDirectory() as tmp:
            dummy = Path(tmp) / "ok.pdf"
            dummy.write_bytes(b"%PDF-1.4\n%%EOF")
            with self.assertRaises(ValidationError):
                dispatch_tool("word_to_pdf", dummy, Path(tmp), 10)


if __name__ == "__main__":
    unittest.main()
