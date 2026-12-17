import multer from "multer";
import sharp from "sharp";
import { fail } from "./security.js";
const max = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: max + 1,
    files: 1,
    fields: 8,
    fieldSize: 2048,
    fieldNameSize: 40,
    parts: 10,
  },
}).single("photo");
let processing = 0;
export function receive(req, res, next) {
  if (!req.is("multipart/form-data")) return next();
  if (processing >= 4) {
    res.set("Retry-After", "5");
    return fail(
      res,
      503,
      "Demasiadas cargas simultáneas. Intenta en unos segundos.",
    );
  }
  processing++;
  let released = false;
  function release() {
    if (!released) {
      released = true;
      processing--;
    }
  }
  res.once("finish", release);
  res.once("close", release);
  upload(req, res, (err) => {
    if (err instanceof multer.MulterError) return next(err);
    if (err) return fail(res, 400, "Formulario incompleto o inválido.");
    if (req.file?.size > max) return fail(res, 413, "La foto supera los 5 MB.");
    next();
  });
}
export async function convert(file) {
  const b = file.buffer;
  const format = b.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    ? "jpeg"
    : b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "png"
      : b.toString("ascii", 0, 4) === "RIFF" &&
          b.toString("ascii", 8, 12) === "WEBP"
        ? "webp"
        : null;
  if (!format || file.mimetype !== "image/" + format) return null;
  try {
    const image = sharp(b, { limitInputPixels: 25000000, failOn: "warning" });
    const meta = await image.metadata();
    if (meta.format !== format || meta.pages > 1) return null;
    const out = await image
      .rotate()
      .resize({
        width: 1200,
        height: 1200,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 75 })
      .timeout({ seconds: 8 })
      .toBuffer();
    return out.length <= 2097152 ? out : null;
  } catch {
    return null;
  }
}
