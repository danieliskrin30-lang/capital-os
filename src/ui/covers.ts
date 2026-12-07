const base = import.meta.env.BASE_URL;
import type { GoalCover } from '../local/store.js';
export const themes = {
  dawn: { label: 'Горный рассвет', url: base + 'alpine-dawn.webp' },
  lake: { label: 'Альпийское озеро', url: base + 'alpine-lake.webp' },
} as const;
export function coverSource(cover: GoalCover) {
  return cover.type === 'theme' ? themes[cover.theme].url : cover.url;
}
export async function readGoalCover(file: File): Promise<GoalCover> {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 2_000_000 || !file.size) {
    throw new Error('Выберите PNG, JPEG или WebP размером до 2 МБ.');
  }
  const url = await new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Файл не удалось прочитать.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = url;
  try { await image.decode(); } catch { throw new Error('Изображение не удалось открыть.'); }
  if (image.naturalWidth * image.naturalHeight > 16_000_000) throw new Error('Выберите изображение до 16 мегапикселей.');
  return { type:'local', url };
}
