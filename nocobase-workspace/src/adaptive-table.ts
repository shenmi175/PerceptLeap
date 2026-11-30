import "./adaptive-table.css";

const sampledRows = 32;
const sampleCharacters = 96;
const maximumPreferredWidth = 360;
const columnWidthProperty = "--document-table-auto-column-width";
const tableWidthProperty = "--document-table-grid-width";

function nativeColumnWidth(column: HTMLTableColElement) {
  const width = Number.parseFloat(column.style.width);
  return Number.isFinite(width) && width > 0 ? width : 0;
}

function readPreferredWidths(table: HTMLTableElement, columnCount: number) {
  const headerWidths = Array<number>(columnCount).fill(0);
  const firstCell = table.rows[0]?.cells[0];
  const context = table.ownerDocument.createElement("canvas").getContext("2d");
  if (!context || !firstCell) return headerWidths;

  const bodyWidths = Array.from({ length: columnCount }, () => [] as number[]);
  const occupiedUntil = Array<number>(columnCount).fill(0);
  const count = Math.min(table.rows.length, sampledRows);
  const indexes = Array.from({ length: count }, (_, index) =>
    count === 1 ? 0 : Math.round(index * (table.rows.length - 1) / (count - 1)));
  const sample = new Set(indexes);
  // When rows span, walk skipped rows to track which columns are occupied.
  const hasRowSpans = Boolean(table.querySelector(':is(td, th)[rowspan]:not([rowspan="1"])'));
  const headerStyle = getComputedStyle(table.querySelector("th") || firstCell);
  const bodyStyle = getComputedStyle(table.querySelector("td") || firstCell);

  for (let index = 0; index < (hasRowSpans ? table.rows.length : count); index++) {
    const rowIndex = hasRowSpans ? index : indexes[index];
    const cells = Array.from(table.rows[rowIndex].cells);
    const isSampled = sample.has(rowIndex);
    const isHeader = cells.every((cell) => cell.tagName === "TH");
    const style = isHeader ? headerStyle : bodyStyle;
    if (isSampled) context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const padding = (Number.parseFloat(style.paddingInlineStart) || 0) + (Number.parseFloat(style.paddingInlineEnd) || 0) + 2;
    let column = 0;
    for (const cell of cells) {
      while (column < columnCount && occupiedUntil[column] > rowIndex) column++;
      if (column >= columnCount) break;

      const columnEnd = Math.min(column + cell.colSpan, columnCount);
      const rowEnd = cell.rowSpan ? rowIndex + cell.rowSpan : table.rows.length;
      occupiedUntil.fill(rowEnd, column, columnEnd);

      // Spanning cells don't report the preferred width of an individual column.
      if (isSampled && cell.colSpan === 1) {
        const content = (cell.textContent || "").slice(0, sampleCharacters).replace(/\s+/g, " ").trim();
        const width = context.measureText(content).width + padding;
        if (isHeader) headerWidths[column] = Math.max(headerWidths[column], width);
        else bodyWidths[column].push(width);
      }
      column = columnEnd;
    }
  }

  return bodyWidths.map((widths, column) => {
    const percentile = widths.sort((a, b) => a - b)[Math.ceil(widths.length * 0.75) - 1] ?? 0;
    return Math.min(maximumPreferredWidth, Math.ceil(Math.max(headerWidths[column], percentile)));
  });
}

function writeWidth(element: HTMLElement, property: string, width: number | undefined) {
  const next = width === undefined ? "" : `${width}px`;
  const current = element.style.getPropertyValue(property);
  if (current === next) return;
  if (next) element.style.setProperty(property, next);
  else element.style.removeProperty(property);
}

/**
 * Fit unset columns to the available track without changing the ProseMirror document.
 * The native resizer's inline col widths take precedence over the CSS variables.
 */
export function bindAdaptiveTable(viewport: HTMLElement): () => void {
  const block = viewport.parentElement;
  const table = viewport.querySelector<HTMLTableElement>(":scope > .tableWrapper-inner > table, :scope > table");
  const colgroup = table?.querySelector<HTMLTableColElement>(":scope > colgroup");
  const browser = viewport.ownerDocument.defaultView;
  if (!block || !table || !colgroup || !browser) return () => {};

  block.dataset.adaptiveTable = "true";
  let frame = 0;
  let preferredWidths: number[] = [];
  let needsPreferredWidths = true;
  let nativeWidths = new Map<HTMLTableColElement, number>();

  const updateLayout = () => {
    frame = 0;
    const columns = Array.from(colgroup.querySelectorAll<HTMLTableColElement>(":scope > col"));
    if (!columns.length || !viewport.clientWidth) return;

    if (needsPreferredWidths || preferredWidths.length !== columns.length) {
      preferredWidths = readPreferredWidths(table, columns.length);
      needsPreferredWidths = false;
    }

    const widths = columns.map(nativeColumnWidth);
    nativeWidths = new Map(columns.map((column, index) => [column, widths[index]]));
    const viewportStyle = getComputedStyle(viewport);
    const tableStyle = getComputedStyle(table);
    const padding = (Number.parseFloat(viewportStyle.paddingInlineStart) || 0) + (Number.parseFloat(viewportStyle.paddingInlineEnd) || 0);
    const minimum = Number.parseFloat(tableStyle.getPropertyValue("--default-cell-min-width"));
    const minimumAutoWidth = Number.isFinite(minimum) && minimum > 0 ? minimum : 120;
    // A collapsed grid occupies one extra pixel beyond the sum of its columns.
    const available = viewport.clientWidth - padding - 1;
    let manualWidth = 0;
    let autoCount = 0;
    let remainingDemand = 0;

    const demands = widths.map((width, index) => {
      manualWidth += width;
      if (width) return 0;
      autoCount++;
      const demand = Math.max(0, preferredWidths[index] - minimumAutoWidth);
      remainingDemand += demand;
      return demand;
    });

    const minimumAutoSpace = autoCount * minimumAutoWidth;
    const autoSpace = autoCount ? Math.max(minimumAutoSpace, Math.floor(available - manualWidth)) : 0;
    let demandBudget = Math.min(remainingDemand, autoSpace - minimumAutoSpace);
    let surplus = autoSpace - minimumAutoSpace - demandBudget;

    columns.forEach((column, index) => {
      if (widths[index]) {
        writeWidth(column, columnWidthProperty, undefined);
        return;
      }
      // Meet measured widths proportionally, then spread any surplus evenly.
      const demand = demands[index];
      const requested = remainingDemand ? Math.round(demandBudget * demand / remainingDemand) : 0;
      const extra = Math.round(surplus / autoCount);
      remainingDemand -= demand;
      demandBudget -= requested;
      surplus -= extra;
      autoCount--;
      writeWidth(column, columnWidthProperty, minimumAutoWidth + requested + extra);
    });
    writeWidth(table, tableWidthProperty, manualWidth + autoSpace);
  };

  const schedule = () => {
    if (!frame) frame = browser.requestAnimationFrame(updateLayout);
  };

  const resize = new ResizeObserver(schedule);
  resize.observe(viewport);

  const content = new MutationObserver(() => {
    needsPreferredWidths = true;
    schedule();
  });
  content.observe(table, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["colspan", "rowspan"] });

  const nativeResize = new MutationObserver((records) => {
    if (records.some(({ target }) => target instanceof HTMLTableColElement && nativeColumnWidth(target) !== nativeWidths.get(target))) schedule();
  });
  nativeResize.observe(colgroup, { subtree: true, attributes: true, attributeFilter: ["style"] });

  updateLayout();
  return () => {
    if (frame) browser.cancelAnimationFrame(frame);
    nativeResize.disconnect();
    content.disconnect();
    resize.disconnect();
    delete block.dataset.adaptiveTable;
    writeWidth(table, tableWidthProperty, undefined);
    for (const column of colgroup.querySelectorAll<HTMLTableColElement>(":scope > col")) writeWidth(column, columnWidthProperty, undefined);
  };
}
