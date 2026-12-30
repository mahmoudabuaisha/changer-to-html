"""Makes a digital PDF with LibreOffice, so the text layer is tested on a second, unrelated producer."""
import pathlib
import subprocess

OUT = pathlib.Path(__file__).resolve().parents[1] / 'files'
rows = [('1', 'أعمال دهان الطابق الأول', '120', '18.00', '2,160.00'), ('2', 'صيانة لوحات الكهرباء', '4', '350.00', '1,400.00'), ('3', 'لافتات إرشادية Signs', '15', '42.50', '637.50')]
cells = lambda r, t: '<tr>' + ''.join(f'<{t}>{c}</{t}>' for c in r) + '</tr>'
html = f'''<html dir="rtl"><head><meta charset="utf-8"><style>@page{{size:A4;margin:20mm}}body{{font-family:"DejaVu Sans";font-size:11pt}}
table{{width:100%;border-collapse:collapse}}td,th{{border:1px solid #444;padding:4pt}}</style></head><body>
<h2>عرض سعر رقم QT-2026-0088</h2><p>السادة بلدية الوادي الأخضر</p><p>التاريخ: 21/05/2026</p>
<table border="1" cellspacing="0" cellpadding="5" width="100%">{cells(('#', 'البيان', 'الكمية', 'السعر', 'المجموع'), 'th')}{''.join(cells(r, 'td') for r in rows)}</table>
<p>الإجمالي 4,197.50 شيكل لا غير</p><p>هذا العرض صالح لمدة ثلاثين يوما من تاريخه.</p></body></html>'''
src = OUT / 'digital-office.html'
src.write_text(html, 'utf-8')
subprocess.run(['soffice', '--headless', '--convert-to', 'pdf:writer_web_pdf_Export', '--outdir', str(OUT), str(src)], check=True, capture_output=True, timeout=90)
src.unlink()
