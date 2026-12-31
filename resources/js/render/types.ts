/**
 * The document model, mirroring docs/schema/document.schema.json.
 *
 * - Money is an integer in the currency's minor units, never a float.
 * - Dates are ISO 8601 plus the pattern they were written in.
 * - Geometry is millimetres from the page's top-left corner in both directions.
 * - Statuses are machine values; labels live in the UI.
 */
export type Direction = 'rtl' | 'ltr';
export type Language = 'ar' | 'en' | 'mixed' | 'none';
export type Digits = 'latin' | 'arabic_indic' | 'extended_arabic_indic';
export interface Box { x: number; y: number; w: number; h: number }
export type Point = [number, number];
export type Quad = [Point, Point, Point, Point];
export interface Stroke { color: string; widthMm: number; style: 'solid' | 'dashed' | 'dotted' | 'double' | 'none' }
export interface TextStyle { fontFamily: string; originalFont: string | null; fontSizePt: number; fontWeight: number; italic: boolean; underline: boolean; color: string; letterSpacingPt: number }
export interface BoxStyle { fill: string | null; opacity: number; borderTop: Stroke | null; borderRight: Stroke | null; borderBottom: Stroke | null; borderLeft: Stroke | null; radiusMm: number; paddingMm: [number, number, number, number] }
export interface NumberFormat { digits: Digits; decimalSeparator: string; groupSeparator: string; fractionDigits: number; negative: 'minus_before' | 'minus_after' | 'parentheses'; unitPosition: 'before' | 'after' | 'none'; unitSpace: boolean }
export interface Currency { code: string; minorDigits: number; display: string }
export interface Decimal { unscaled: number; scale: number }
export type Value =
  | { type: 'money'; amountMinor: number; extraDigits: number; currency: string; format: NumberFormat }
  | { type: 'number' | 'percent'; decimal: Decimal; format: NumberFormat }
  | { type: 'date'; iso: string | null; candidates: string[]; displayPattern: string; digits: Digits; monthNames: 'none' | 'ar_levant' | 'ar_gulf' | 'en' }
  | { type: 'code'; normalized: string; checksum: 'valid' | 'invalid' | 'not_applicable' };
export type Review = 'ok' | 'doubtful' | 'unreadable' | 'accepted' | 'corrected';
export interface Reading { source: 'pdf_text' | 'ocr' | 'vision' | 'vision_crop'; text: string | null; confidence: number | null }
export interface Evidence { region: Quad | null; originalText: string | null; confidence: number; readings: Reading[]; disagreement: boolean; alternatives: string[]; review: Review }
export type TokenKind = 'word' | 'number' | 'money' | 'percent' | 'date' | 'code' | 'symbol' | 'placeholder';
export interface Token { id: string; kind: TokenKind; text: string; spaceAfter: boolean; direction: Direction; language: Language; value: Value | null; role: string | null; style?: Partial<TextStyle>; evidence: Evidence; templateField: string | null }
export interface Line { baselineMm: number; widthMm: number; tokens: Token[]; wordSpacingMm?: number }
export interface Fit { mode: 'auto' | 'wrap' | 'fixed'; scale: number; extendMm: { left: number; right: number }; overflow: boolean }
export interface TextBody { direction: Direction; align: 'start' | 'center' | 'end' | 'justify'; verticalAlign: 'top' | 'middle' | 'bottom'; style: TextStyle; lineHeightMm: number; lines: Line[]; fit: Fit }
interface Base { id: string; box: Box; originalBox: Box | null; rotationDeg: number; z: number; locked: boolean; hidden: boolean; style: BoxStyle; role: string | null; evidence: Evidence }
export interface TextElement extends Base { type: 'text'; body: TextBody }
export interface CellElement extends Base { type: 'cell'; tableId: string; rowId: string; columnId: string; rowSpan: number; columnSpan: number; body: TextBody }
export interface TableElement extends Base { type: 'table'; direction: Direction; columns: { id: string; widthMm: number; role: string | null }[]; rows: { id: string; heightMm: number; kind: 'header' | 'item' | 'summary' | 'other' }[]; repeatHeader: boolean; continues?: string /* the table on an earlier page that this one goes on from */ }
export interface ImageElement extends Base { type: 'image' | 'signature' | 'stamp' | 'qr'; asset: string; crop: Box | null /* fractions of the stored picture, 0 to 1 */ }
export interface LineElement extends Base { type: 'line'; from: Point; to: Point; stroke: Stroke }
export interface ShapeElement extends Base { type: 'shape'; shape: 'rect' | 'ellipse' | 'path'; svgPath: string | null; stroke: Stroke | null; checked?: boolean; tickColor?: string }
export type Element = TextElement | CellElement | TableElement | ImageElement | LineElement | ShapeElement;
export type DocumentKind = 'invoice' | 'quotation' | 'financial_table' | 'contract' | 'form' | 'letter' | 'brochure' | 'other';
export interface Page { id: string; widthMm: number; heightMm: number; direction: Direction; background: { color: string; asset: string | null }; sourceKind: 'digital_pdf' | 'scan' | 'photo'; documentKind: DocumentKind; renderMode: 'clean' | 'layered'; renderModeChosenBy: 'auto' | 'user'; source: { pageIndex: number; originalImage: string; cleanImage: string; corners: Quad | null; cornersChosenBy: 'auto' | 'user'; homography: number[] | null }; selfCheck: { rounds: number; bestRound: number; score: number; remaining: { text: string; elementId: string | null }[] } | null; elements: Element[] }
/** A ref with sign -1 subtracts the absolute value, so "-47.00" and "47.00" both work as a discount. A signed percentage applies to the product before it. */
export type Ref = { token: string; sign?: 1 | -1 } | { column: string; tableId: string; sign?: 1 | -1 };
export type Op = 'multiply' | 'sum' | 'subtract' | 'percent_of' | 'percent_within' | 'money_to_words';
export interface Formula { id: string; target: string; op: Op; inputs: Ref[]; rounding: 'half_up' | 'half_even' | 'down'; enabled: boolean; overridden: boolean; words: { language: 'ar' | 'en'; prefix: string; suffix: string } | null }
/** A remark from Claude about wording. It holds only while the word still reads the same. */
export interface LanguageNote { tokenId: string; text: string; suggestion: string | null; note: string; kind: 'spelling' | 'name' }
export interface DocumentModel { schemaVersion: 1; id: string; revision: number; title: string; language: Language; direction: Direction; currency: Currency | null; recalculation: 'on' | 'off'; ignoredFindings?: string[]; languageNotes?: LanguageNote[]; contentChanged?: boolean; contentHash: string; convertedContentHash: string; fontSubstitutions: { original: string; used: string }[]; pages: Page[]; formulas: Formula[] }
