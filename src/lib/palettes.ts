import type { PaletteId } from '../types';

export interface PaletteOption {
  id: PaletteId;
  label: string;
  hint: string;
  colors: [string, string, string];
}

export const PALETTES: PaletteOption[] = [
  { id: 'lavender', label: 'Лаванда', hint: 'Мягкий фиолетовый акцент', colors: ['#b9a3e3', '#d6c8f2', '#9a7ad2'] },
  { id: 'ocean', label: 'Океан', hint: 'Синий и лазурный', colors: ['#58a6f2', '#9ad4ff', '#3b84d8'] },
  { id: 'mint', label: 'Мята', hint: 'Изумруд и бирюза', colors: ['#55cdb0', '#a3ecd8', '#35a88c'] },
  { id: 'rose', label: 'Роза', hint: 'Пудровый розовый', colors: ['#eb8db5', '#f9c5da', '#d06292'] },
  { id: 'amber', label: 'Янтарь', hint: 'Мёд и тёплое золото', colors: ['#eab058', '#f8d99e', '#cf9135'] },
  { id: 'sunset', label: 'Закат', hint: 'Коралл и абрикос', colors: ['#f28371', '#fac0a8', '#dd5f4e'] },
  { id: 'crimson', label: 'Рубин', hint: 'Насыщенный ягодный', colors: ['#eb647e', '#f8a3b2', '#c93c57'] },
  { id: 'mono', label: 'Монохром', hint: 'Серебро и графит', colors: ['#b8c1cf', '#ecf0f6', '#8c97a8'] },
];
