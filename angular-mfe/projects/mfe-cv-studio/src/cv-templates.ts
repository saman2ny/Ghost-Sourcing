/**
 * ============================================================================
 * 200-Template Creative & ATS-Readable Resume Engine (`cv-templates.ts`)
 * ============================================================================
 * 10 visually distinct Creative Designer Layouts × 5 Typography Pairings ×
 * 4 Signature Style Variants = 200 presets (`tpl-001`..`tpl-200`), paired
 * with 12 rich curated Designer Palettes + custom hex color picker.
 * ============================================================================
 */

export type LayoutKind =
  | 'dark_sidebar'
  | 'mercury_flow'
  | 'classic_photo_right'
  | 'stone_sidebar'
  | 'harvard_compact'
  | 'modern_right_date'
  | 'timeline_studio'
  | 'split_magazine'
  | 'swiss_grid'
  | 'tech_terminal';

export type FontKind = 'sans' | 'serif' | 'humanist' | 'mono_tech' | 'editorial';
export type HeaderStyleKind = 'underline' | 'pill_tag' | 'framed' | 'clean_caps';

export interface CvTemplatePreset {
  id: string;
  index: number;
  name: string;
  category: string;
  tags: string[];
  layout: LayoutKind;
  layoutLabel: string;
  font: FontKind;
  fontLabel: string;
  fontFamily: string;
  headingFontFamily: string;
  headerStyle: HeaderStyleKind;
  headerStyleLabel: string;
  defaultAccent: string;
  secondaryAccent: string;
  compact: boolean;
}

const LAYOUTS: Array<{
  id: LayoutKind;
  label: string;
  category: string;
  tags: string[];
  accent: string;
  secondary: string;
  compact?: boolean;
}> = [
  { id: 'dark_sidebar', label: 'Atlantic Blue', category: 'Popular', tags: ['Popular', 'Modern', 'Creative', 'Photo'], accent: '#1f2d3d', secondary: '#2e3e50' },
  { id: 'mercury_flow', label: 'Mercury Flow', category: 'Popular', tags: ['Popular', 'Modern', 'Simple', 'Photo'], accent: '#1f2d3d', secondary: '#475569' },
  { id: 'classic_photo_right', label: 'Classic Executive', category: 'Popular', tags: ['Popular', 'Simple', 'Photo', 'First Job'], accent: '#0f172a', secondary: '#475569' },
  { id: 'stone_sidebar', label: 'Soft Stone Sidebar', category: 'Modern', tags: ['Popular', 'Modern', 'Photo', 'Creative'], accent: '#1f2937', secondary: '#64748b' },
  { id: 'harvard_compact', label: 'Harvard Clean', category: 'Compact', tags: ['Simple', 'Compact', 'First Job'], accent: '#0f172a', secondary: '#334155', compact: true },
  { id: 'modern_right_date', label: 'Modern Clean', category: 'Simple', tags: ['Simple', 'Modern', 'First Job'], accent: '#1e293b', secondary: '#0284c7' },
  { id: 'timeline_studio', label: 'True Blue', category: 'Modern', tags: ['Popular', 'Simple', 'Modern', 'First Job'], accent: '#1d4ed8', secondary: '#2563eb' },
  { id: 'split_magazine', label: 'Editorial Rule', category: 'Simple', tags: ['Simple', 'Compact', 'First Job'], accent: '#111827', secondary: '#374151', compact: true },
  { id: 'swiss_grid', label: 'Minimal Swiss', category: 'Modern', tags: ['Simple', 'Modern', 'Compact'], accent: '#0f172a', secondary: '#475569' },
  { id: 'tech_terminal', label: 'Forest Sidebar Right', category: 'Creative', tags: ['Creative', 'Modern', 'Photo'], accent: '#1e3a2f', secondary: '#2d5a47' },
];

const FONTS: Array<{ id: FontKind; label: string; body: string; heading: string }> = [
  { id: 'serif', label: 'Editorial Serif', body: 'Georgia, "Times New Roman", serif', heading: 'Georgia, "Times New Roman", serif' },
  { id: 'sans', label: 'Modern Geometric', body: 'Inter, "Segoe UI", Arial, sans-serif', heading: 'Inter, "Segoe UI", Arial, sans-serif' },
  { id: 'humanist', label: 'Studio Humanist', body: '"Trebuchet MS", "Segoe UI", sans-serif', heading: '"Trebuchet MS", "Segoe UI", sans-serif' },
  { id: 'mono_tech', label: 'Creative Mono', body: 'Inter, Arial, sans-serif', heading: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
  { id: 'editorial', label: 'Magazine Classic', body: '"Palatino Linotype", Palatino, Georgia, serif', heading: '"Palatino Linotype", Palatino, Georgia, serif' },
];

const HEADER_STYLES: Array<{ id: HeaderStyleKind; label: string }> = [
  { id: 'pill_tag', label: 'Shaded Bar' },
  { id: 'underline', label: 'Bold Rule' },
  { id: 'framed', label: 'Outline Tag' },
  { id: 'clean_caps', label: 'Minimal Caps' },
];

export const CURATED_ACCENT_SWATCHES: Array<{ hex: string; name: string }> = [
  { hex: '#1f2d3d', name: 'Atlantic Navy' },
  { hex: '#1e3a2f', name: 'Forest Pine' },
  { hex: '#263563', name: 'Royal Indigo' },
  { hex: '#4a1c24', name: 'Executive Burgundy' },
  { hex: '#1e242b', name: 'Charcoal Ink' },
  { hex: '#0284c7', name: 'Electric Sky' },
  { hex: '#0d9488', name: 'Ocean Teal' },
  { hex: '#be123c', name: 'Editorial Rose' },
  { hex: '#c2410c', name: 'Terracotta' },
  { hex: '#4338ca', name: 'Cobalt' },
  { hex: '#7c3aed', name: 'Studio Violet' },
  { hex: '#334155', name: 'Modern Slate' },
];

export const ALL_200_TEMPLATES: CvTemplatePreset[] = (() => {
  const list: CvTemplatePreset[] = [];
  let seq = 1;
  // Interleave all 10 distinct creative layouts so every gallery page showcases
  // completely different designs & color palettes side-by-side (never 12 copies of one layout).
  for (const font of FONTS) {
    for (const hs of HEADER_STYLES) {
      for (const layout of LAYOUTS) {
        const num = String(seq).padStart(3, '0');
        list.push({
          id: `tpl-${num}`,
          index: seq,
          name: `${layout.label} #${num}`,
          category: layout.category,
          tags: layout.tags,
          layout: layout.id,
          layoutLabel: layout.label,
          font: font.id,
          fontLabel: font.label,
          fontFamily: font.body,
          headingFontFamily: font.heading,
          headerStyle: hs.id,
          headerStyleLabel: hs.label,
          defaultAccent: layout.accent,
          secondaryAccent: layout.secondary,
          compact: Boolean(layout.compact),
        });
        seq++;
      }
    }
  }
  return list;
})();

const LEGACY_MAP: Record<string, string> = {
  executive: 'tpl-001',
  modern: 'tpl-002',
  left_bar: 'tpl-009',
  emerald: 'tpl-003',
  minimal: 'tpl-007',
  twocol: 'tpl-004',
};

export function resolveTemplatePreset(rawId: string | null | undefined): CvTemplatePreset {
  const key = String(rawId || 'tpl-001').trim();
  const mapped = LEGACY_MAP[key] || key;
  return ALL_200_TEMPLATES.find((t) => t.id === mapped) || ALL_200_TEMPLATES[0];
}

export function sanitizeHexColor(raw: string | null | undefined, fallback = '#1e1b4b'): string {
  const s = String(raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

export function hexToSoftTint(hex: string, alpha = 0.09): string {
  const clean = sanitizeHexColor(hex, '#0284c7').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function hexToBorderTint(hex: string): string {
  return hexToSoftTint(hex, 0.28);
}

export function shiftHexForGradient(hex: string): string {
  const clean = sanitizeHexColor(hex, '#0284c7').slice(1);
  const r = Math.min(255, parseInt(clean.slice(0, 2), 16) + 34);
  const g = Math.max(0, parseInt(clean.slice(2, 4), 16) - 18);
  const b = Math.min(255, parseInt(clean.slice(4, 6), 16) + 48);
  return `rgb(${r}, ${g}, ${b})`;
}
