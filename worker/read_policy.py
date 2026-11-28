"""Read one real document from stdin. Produce JSON only; never log source text."""
import datetime as dt
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 6 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 24_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)


class DocumentError(Exception):
    pass


def limit_resources():
    # Linux containers inherit these limits in Poppler and Tesseract child processes.
    if sys.platform.startswith("linux"):
        import resource
        for kind, limit in [(resource.RLIMIT_AS, 1024**3), (resource.RLIMIT_FSIZE, 48 * 1024**2),
                            (resource.RLIMIT_CPU, 30)]:
            current, hard = resource.getrlimit(kind)
            cap = min(limit, hard) if hard != resource.RLIM_INFINITY else limit
            resource.setrlimit(kind, (cap, hard))


def normal_date(value):
    value = re.sub(r"[./]", "-", value)
    for form in ("%Y-%m-%d", "%d-%m-%Y", "%d-%b-%Y", "%d-%B-%Y"):
        try:
            return dt.datetime.strptime(value, form).date().isoformat()
        except ValueError:
            continue
    return None


def extract_fields(text):
    # Only suggest values adjacent to recognizable labels. The form owner checks every field.
    fields = {}
    def match(pattern):
        m = re.search(pattern, text, flags=re.I | re.M)
        return m.group(1).strip() if m else None
    def save(key, val):
        if val:
            fields[key] = val
    sep = r"[ \t]*(?:[:#–-][ \t]*)?"
    code = match(r"\bpolicy[ \t]*(?:no\.?|number|id)\b\.?" + sep + r"([A-Z0-9][A-Z0-9./_-]{2,78})")
    if code and re.search(r"\d", code):
        save("number", code)
    insurer = match(r"^[ \t]*(?:name of insurer|insurance company|insurer(?: name)?)" + sep + r"([^\n|:]{2,120})$")
    save("insurer", insurer)
    # Common Indian state and Bharat-series registration formats.
    reg = match(r"\b([A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{1,3}[ -]?\d{4}|\d{2}[ -]?BH[ -]?\d{4}[ -]?[A-Z]{1,2})\b")
    if reg:
        save("plate", re.sub(r"[ -]", "", reg.upper()))
    date = r"(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.](?:\d{1,2}|[A-Za-z]{3,9})[-/.]\d{4})"
    for key, label in [("starts", r"valid from|start date|inception date|coverage start|from"),
                       ("ends", r"valid (?:to|until)|expiry date|date of expiry|end date|coverage end|to")]:
        found = match(r"\b(?:" + label + r")\b" + sep + date)
        if found:
            save(key, normal_date(found))
    money = match(r"\b(?:total (?:policy )?premium(?: payable)?|gross premium|premium paid)" + sep +
                  r"(?:(?:INR|Rs\.?|₹)[ \t]*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)(?![\d.])")
    if money:
        save("premium", money.replace(",", ""))
    return fields


def scan(raw):
    if not raw or len(raw) > MAX_BYTES:
        raise DocumentError("Choose a document of up to 6 MiB.")
    with tempfile.TemporaryDirectory(prefix="motorlog-") as tmp:
        folder = Path(tmp)
        embedded = {}
        if raw.startswith(b"%PDF-"):
            src, prefix = folder / "source.pdf", folder / "page"
            src.write_bytes(raw)
            text_path = folder / "page.txt"
            text_read = subprocess.run(
                ["pdftotext", "-f", "1", "-l", "1", "-layout", "-enc", "UTF-8", str(src), str(text_path)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=8)
            if text_read.returncode == 0 and text_path.exists():
                with text_path.open(encoding="utf-8", errors="replace") as text_file:
                    embedded = extract_fields(text_file.read(120_000))
            if len(embedded) == 6:
                return {"state": "suggested", "method": "PDF text", "fields": embedded,
                        "message": "Read from the PDF text. Check each suggested field against the certificate."}
            conversion = subprocess.run(
                ["pdftoppm", "-f", "1", "-l", "1", "-scale-to", "2200", "-gray", "-png", "-singlefile",
                 str(src), str(prefix)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20)
            if conversion.returncode or not prefix.with_suffix(".png").exists():
                raise DocumentError("The PDF could not be opened. Upload an unlocked PDF or an image of the summary page.")
            source = prefix.with_suffix(".png")
        elif raw.startswith(b"\x89PNG\r\n\x1a\n") or raw.startswith(b"\xff\xd8\xff"):
            source = io.BytesIO(raw)
        else:
            raise DocumentError("Choose a PDF, PNG or JPEG file.")
        with Image.open(source) as im:
            if im.width * im.height > Image.MAX_IMAGE_PIXELS:
                raise DocumentError("Resize the image to 24 megapixels or less.")
            # Shrink large phone photographs before duplicating pixels for orientation and greyscale.
            im.draft("RGB", (2600, 2600))
            im.thumbnail((2600, 2600))
            page = ImageOps.exif_transpose(im).convert("L")
            clean_page = folder / "input.png"
            ImageOps.autocontrast(page).save(clean_page)
        try:
            ocr = subprocess.run(["tesseract", str(clean_page), "stdout", "-l", "eng", "--oem", "1", "--psm", "3"],
                                 capture_output=True, timeout=28, env={**os.environ, "OMP_THREAD_LIMIT": "1"})
        except subprocess.TimeoutExpired:
            return {"state": "suggested" if embedded else "manual", "fields": embedded,
                    "message": "Image reading timed out. Check the fields and copy any missing details."}
        if ocr.returncode:
            return {"state": "suggested" if embedded else "manual", "fields": embedded,
                    "message": "The image reader could not finish. Copy any missing details from the certificate."}
        text = ocr.stdout.decode("utf-8", errors="replace")
        fields = {**extract_fields(text), **embedded}
        return {"state": "suggested" if fields else "manual", "fields": fields,
                "method": "PDF text + neural OCR" if embedded else "Neural OCR",
                "message": "Check each suggested field against your certificate." if fields else
                           "No labelled fields were recognised on page one. Copy the details from your document."}


if __name__ == "__main__":
    limit_resources()
    try:
        print(json.dumps(scan(sys.stdin.buffer.read(MAX_BYTES + 1))))
    except (DocumentError, Image.DecompressionBombError, Image.DecompressionBombWarning,
            UnidentifiedImageError, subprocess.TimeoutExpired, OSError, ValueError) as exc:
        if isinstance(exc, FileNotFoundError):
            print(json.dumps({"error": "OCR tools are unavailable. Rebuild the application image.", "service": True}))
        else:
            message = str(exc) if isinstance(exc, DocumentError) else "The file could not be decoded. Try a clear PDF, PNG or JPEG."
            print(json.dumps({"error": message}))
