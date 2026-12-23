# DocGen

Fills a formatted Word template with data and returns a PDF. Use it as a website or as an API. Generated files are not kept.

## Run it

With Docker:

```sh
docker compose up --build
```

Without Docker, you need Node.js 22 or later and LibreOffice (`soffice` on the PATH):

```sh
npm ci
npm ci --prefix web
npm run build --prefix web
npm start
```

Either way, the website is at http://127.0.0.1:3000.

To make a PDF through the API:

```sh
jq '{template: "invoice", data: .}' templates/invoice/sample.json > request.json
curl -H 'content-type: application/json' -d @request.json -o invoice.pdf http://127.0.0.1:3000/v1/documents
```

`npm run generate -- invoice templates/invoice/sample.json invoice.pdf` does the same without the API. `npm test` runs the tests, and `npm run e2e --prefix web` tests the website while the API is running.

To work on the website, run `npm start` and `npm run dev --prefix web` side by side.

**There are no access keys yet.** The API only accepts connections from the same computer. Do not put it online as it is.

## API

| Call | Result |
| --- | --- |
| `GET /v1/templates` | Every template, with its fields (JSON Schema) and sample data |
| `POST /v1/documents` | The PDF. The body is `{"template": "invoice", "data": {...}}`, up to 1 MB |

Errors are JSON: `{"error": {"code": "...", "message": "..."}}`.

| Status | Code | Meaning |
| --- | --- | --- |
| 400, 413, 415 | `bad_request` | The request is not valid JSON, is too large, or lacks `template` or `data` |
| 404 | `unknown_template` | No template has that name |
| 422 | `invalid_data` | `error.fields` lists each field to fix |
| 503 | `busy` | Too many documents at once. Try again after the seconds in `Retry-After` |
| 500 | `generation_failed` | The PDF could not be made |

The API fills the template. A separate converter, which has no internet access, turns it into a PDF. It makes 2 PDFs at a time and lets 20 more wait.

## Templates

Each folder in `templates/` is one document type:

- `template.docx`: the layout. Edit it in Word.
- `schema.json`: the fields it needs.
- `sample.json`: made-up data for testing.

The website builds its form from `schema.json`. It supports text fields and lists of text fields. A text field with a `maxLength` above 200 gets a larger box, and `title` changes its label.

Placeholders take the formatting they have in Word:

| In Word | Result |
| --- | --- |
| `{customer_name}` | The value |
| `{#items}` … `{/items}` | Repeats a table row for each item |
| `{#notes}` … `{/notes}` | Shown only when `notes` is sent |

Values are printed exactly as sent. DocGen does not calculate totals or format numbers and dates.

Every font used in a template must be in the converter image, otherwise another font replaces it and the layout can shift. Arial, Times New Roman, Courier New and Calibri have replacements of the same width. For Thai text, set the font for complex scripts to Tahoma, which Loma replaces.

This repository is public. Do not commit real customer data.
