export interface Country {
  code: string;
  /** language tag for text taken from this storefront, so screen readers pronounce it correctly */
  lang: string;
  name: string;
  language: string;
  flag: string;
  /** the storefront is already in English, so nothing needs translating */
  english?: boolean;
}

// Storefronts offered in the picker. The first five are the ones suggested in docs/PROCESS.md.
export const COUNTRIES: Country[] = [
  { code: "jp", lang: "ja", name: "Japan", language: "Japanese", flag: "🇯🇵" },
  { code: "kr", lang: "ko", name: "South Korea", language: "Korean", flag: "🇰🇷" },
  { code: "de", lang: "de", name: "Germany", language: "German", flag: "🇩🇪" },
  { code: "fr", lang: "fr", name: "France", language: "French", flag: "🇫🇷" },
  { code: "br", lang: "pt-BR", name: "Brazil", language: "Brazilian Portuguese", flag: "🇧🇷" },
  { code: "au", lang: "en-AU", name: "Australia", language: "Australian English", flag: "🇦🇺", english: true },
  { code: "gb", lang: "en-GB", name: "United Kingdom", language: "British English", flag: "🇬🇧", english: true },
  { code: "es", lang: "es", name: "Spain", language: "Spanish", flag: "🇪🇸" },
  { code: "it", lang: "it", name: "Italy", language: "Italian", flag: "🇮🇹" },
  { code: "nl", lang: "nl", name: "Netherlands", language: "Dutch", flag: "🇳🇱" },
  { code: "se", lang: "sv", name: "Sweden", language: "Swedish", flag: "🇸🇪" },
  { code: "pl", lang: "pl", name: "Poland", language: "Polish", flag: "🇵🇱" },
  { code: "tr", lang: "tr", name: "Türkiye", language: "Turkish", flag: "🇹🇷" },
  { code: "in", lang: "hi", name: "India", language: "Hindi and Indian English", flag: "🇮🇳" },
  { code: "id", lang: "id", name: "Indonesia", language: "Indonesian", flag: "🇮🇩" },
  { code: "th", lang: "th", name: "Thailand", language: "Thai", flag: "🇹🇭" },
  { code: "vn", lang: "vi", name: "Vietnam", language: "Vietnamese", flag: "🇻🇳" },
  { code: "tw", lang: "zh-Hant", name: "Taiwan", language: "Traditional Chinese", flag: "🇹🇼" },
  { code: "mx", lang: "es-MX", name: "Mexico", language: "Mexican Spanish", flag: "🇲🇽" },
  { code: "cn", lang: "zh-Hans", name: "China", language: "Simplified Chinese", flag: "🇨🇳" },
];

export const HOME = "us";

export function country(code: string): Country {
  return COUNTRIES.find((c) => c.code === code) ?? { code, name: code.toUpperCase(), language: "the local language", flag: "", lang: "en" };
}

/** True when an English-only reader cannot read this storefront as it comes. */
export function needsTranslation(code: string): boolean {
  return code !== HOME && !country(code).english;
}

export function isCountry(code: unknown): code is string {
  return typeof code === "string" && COUNTRIES.some((c) => c.code === code);
}

// App Store genre ids for the feed filter.
export const GENRES: { id: number; name: string }[] = [
  { id: 6000, name: "Business" },
  { id: 6017, name: "Education" },
  { id: 6016, name: "Entertainment" },
  { id: 6015, name: "Finance" },
  { id: 6023, name: "Food & Drink" },
  { id: 6014, name: "Games" },
  { id: 6013, name: "Health & Fitness" },
  { id: 6012, name: "Lifestyle" },
  { id: 6020, name: "Medical" },
  { id: 6011, name: "Music" },
  { id: 6010, name: "Navigation" },
  { id: 6009, name: "News" },
  { id: 6008, name: "Photo & Video" },
  { id: 6007, name: "Productivity" },
  { id: 6006, name: "Reference" },
  { id: 6024, name: "Shopping" },
  { id: 6005, name: "Social Networking" },
  { id: 6004, name: "Sports" },
  { id: 6003, name: "Travel" },
  { id: 6002, name: "Utilities" },
  { id: 6001, name: "Weather" },
];

// Categories that are not offered as a filter but still appear on apps.
const OTHER_GENRES: Record<number, string> = {
  6018: "Books",
  6021: "Magazines & Newspapers",
  6022: "Catalogs",
  6025: "Stickers",
  6026: "Developer Tools",
  6027: "Graphics & Design",
};

/** Apple's categories are a fixed list, so the English name comes from the id, not from translation. */
export function genreName(id: number | undefined, local: string): string {
  if (!id) return local;
  return GENRES.find((g) => g.id === id)?.name ?? OTHER_GENRES[id] ?? local;
}

export const CHARTS = [
  { key: "topgrossingapplications", label: "Grossing" },
  { key: "topfreeapplications", label: "Free" },
  { key: "toppaidapplications", label: "Paid" },
] as const;

export type ChartKey = (typeof CHARTS)[number]["key"];

export function isChart(key: unknown): key is ChartKey {
  return CHARTS.some((c) => c.key === key);
}
