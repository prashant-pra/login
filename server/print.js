import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { chequeValues, dateBoxLabels, fields, pointsPerMm } from '../shared/cheque.js';

const mm = value => value * pointsPerMm;

function measureFields(template, cheque, font) {
  const values = chequeValues(cheque);
  return Object.entries(template.fields).map(([key, field]) => {
    const characters = [...values[key]];
    const boxedDate = key === 'date';
    let widths;
    try {
      widths = characters.map(character => font.widthOfTextAtSize(character, field.fontSize));
    } catch {
      return { issue: `${fields[key]} contains characters that the sample PDF font cannot print.` };
    }
    const spacing = mm(field.spacing);
    const width = boxedDate
      ? characters.length * spacing
      : widths.reduce((sum, digit) => sum + digit, 0) + Math.max(characters.length - 1, 0) * spacing;
    if (width > mm(field.width) + 0.01) {
      return { issue: `${fields[key]} exceeds its field width. Adjust the template or shorten the text.` };
    }
    return { field, characters, boxedDate, widths, spacing };
  });
}

export async function chequeLayoutIssues(template, cheque) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  return measureFields(template, cheque, font).flatMap(field => field.issue ? [field.issue] : []);
}

export async function renderCheque(template, cheque, { sample = true } = {}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(sample ? 'Sample cheque' : 'Cheque');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([mm(template.width), mm(template.height)]);
  const ink = rgb(0.08, 0.15, 0.20);

  if (sample) {
    page.drawRectangle({ x: 0, y: 0, width: page.getWidth(), height: page.getHeight(), color: rgb(1, 1, 1) });
    page.drawRectangle({
      x: mm(2), y: mm(2), width: mm(template.width - 4), height: mm(template.height - 4),
      borderColor: rgb(0.73, 0.78, 0.76), borderWidth: 0.6,
    });
  }

  for (const { issue, field, characters, boxedDate, widths, spacing } of measureFields(template, cheque, font)) {
    if (issue) throw new Error(issue);
    let x = mm(field.x);
    const baseline = mm(template.height - field.y) - field.fontSize;
    characters.forEach((character, index) => {
      if (boxedDate && sample) {
        const guide = rgb(0.57, 0.64, 0.62);
        const label = dateBoxLabels[index];
        const labelSize = 5;
        page.drawRectangle({ x, y: baseline - 2, width: spacing, height: field.fontSize + 2, borderColor: guide, borderWidth: 0.35 });
        if (field.y >= 2.5) {
          page.drawText(label, {
            x: x + (spacing - font.widthOfTextAtSize(label, labelSize)) / 2,
            y: baseline + field.fontSize + 2, size: labelSize, font, color: guide,
          });
        }
      }
      page.drawText(character, { x: boxedDate ? x + (spacing - widths[index]) / 2 : x, y: baseline, size: field.fontSize, font, color: ink });
      x += boxedDate ? spacing : widths[index] + spacing;
    });
  }

  if (sample) {
    const mark = 'SAMPLE';
    const size = 36;
    page.drawText(mark, {
      x: (page.getWidth() - bold.widthOfTextAtSize(mark, size)) / 2,
      y: page.getHeight() * 0.28,
      size, font: bold, color: rgb(0.45, 0.19, 0.19), opacity: 0.35,
    });
    page.drawText('DEMO ONLY - NOT FOR PAYMENT', { x: mm(5), y: mm(5), size: 7, font: bold, color: ink });
  }
  return pdf.save();
}
