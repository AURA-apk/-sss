import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { requireUser } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
import { UPLOAD_DIR } from "@/lib/uploads";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { originRejected, sameOriginOk } from "@/lib/security";

export const dynamic = "force-dynamic";

const MAX_BYTES = 5 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

/** Проверка сигнатуры файла: расширение не определяет содержимое. */
function sniffExtension(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  )
    return "png";
  if (buf.subarray(0, 4).toString("latin1") === "GIF8") return "gif";
  if (
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "webp";
  // ISO-BMFF: ....ftyp (avif/heic)
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") return "avif";
  return null;
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const rl = rateLimit(`upload:${clientIp(req)}:${user.id}`, 60, 60_000);
  if (!rl.ok)
    return fail(
      `Слишком много загрузок. Подождите ${rl.retryAfterSec} сек.`,
      429
    );

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Ожидается multipart/form-data");
  }

  const file = form.get("file");
  if (!(file instanceof File)) return fail("Файл не получен");
  if (!file.type.startsWith("image/"))
    return fail("Можно прикреплять только изображения");
  if (file.size > MAX_BYTES) return fail("Файл больше 5 МБ");

  const declared = MIME_EXT[file.type];
  if (!declared) return fail("Формат изображения не поддерживается");

  const buffer = Buffer.from(await file.arrayBuffer());
  const actual = sniffExtension(buffer);
  if (!actual) return fail("Файл не является изображением");
  if (actual !== declared)
    return fail("Содержимое файла не соответствует его типу");

  const ext = declared;
  const name = `${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.${ext}`;

  await mkdir(UPLOAD_DIR, { recursive: true });
  // flag wx: имя уникально, перезапись невозможна
  await writeFile(path.join(UPLOAD_DIR, name), buffer, { flag: "wx" });

  return ok({ url: `/api/uploads/${name}` }, 201);
}
