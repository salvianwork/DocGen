# DocGen

Fills a formatted Word template with data and returns a PDF. Generated files are not kept.

## Try it

Needs Node.js 22 or later and LibreOffice (`soffice` on the PATH).

```sh
npm ci
npm run generate -- invoice templates/invoice/sample.json invoice.pdf
npm test
```

## Templates

Each folder in `templates/` is one document type:

- `template.docx`: the layout. Edit it in Word.
- `schema.json`: the fields it needs.
- `sample.json`: made-up data for testing.

Placeholders take the formatting they have in Word:

| In Word | Result |
| --- | --- |
| `{customer_name}` | The value |
| `{#items}` … `{/items}` | Repeats a table row for each item |
| `{#notes}` … `{/notes}` | Shown only when `notes` is sent |

Values are printed exactly as sent. DocGen does not calculate totals or format numbers and dates.

Every font used in a template must be installed on the server, otherwise another font replaces it and the layout can shift.

This repository is public. Do not commit real customer data.
