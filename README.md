# شفا (Shefa)
Egyptian medicine search and prescription reader. The local reader (Tesseract.js, Apache-2.0) runs in the browser and keeps the photo on the device. The smart reader path uploads the photo to a Cloudflare Worker that sends it to Google Gemini to be read; the app does not store the photo. The worker's own retention is not verified here, and Google's free tier is not meant for personal or confidential data.
Drug data: github.com/mahmoudfalous/eg-drugs (CC BY 4.0), snapshot 30 Oct 2026. Prices are indicative, not an official EDA price list.
OCR: Tesseract.js (Apache-2.0).
