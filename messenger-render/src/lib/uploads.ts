import path from "path";

/** Куда складываются загруженные изображения. */
/**
 * Куда складываются загруженные изображения.
 * На Render задайте UPLOAD_DIR=/var/data/uploads (persistent disk) —
 * файлы переживут перезапуск контейнера.
 */
export const UPLOAD_DIR =
  process.env.UPLOAD_DIR || path.join(process.cwd(), "public", "uploads");
