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

## Login

Login is off until you set a password. To turn it on, copy `.env.example` to `.env`, fill in `DOCGEN_PASSWORD`, and start Docker Compose again. Without Docker, set the same variables in your shell.

A login lasts 12 hours or until the server restarts. Five wrong passwords pause logins for a minute.

Other systems can send `Authorization: Bearer <DOCGEN_API_KEY>` instead of logging in.

DocGen only accepts connections from the same computer. Before you put it online, it also needs HTTPS and a `Secure` session cookie.

## API

| Call | Result |
| --- | --- |
| `GET /v1/templates` | Every template, with its fields (JSON Schema) and sample data |
| `GET /v1/session` | Whether a login is needed, and whether you are logged in |
| `POST /v1/session` | Logs in. The body is `{"password": "..."}` |
| `DELETE /v1/session` | Logs out |
| `POST /v1/documents` | The PDF. The body is `{"template": "invoice", "data": {...}}`, up to 1 MB |

Errors are JSON: `{"error": {"code": "...", "message": "..."}}`.

| Status | Code | Meaning |
| --- | --- | --- |
| 400, 413, 415 | `bad_request` | The request is not valid JSON, is too large, or lacks `template` or `data` |
| 401 | `login_needed` | Log in or send the access key |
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

The website builds its form from `schema.json`. A field can be:

| In the schema | In the form | Printed as |
| --- | --- | --- |
| `"type": "string"` | Text. A `maxLength` above 200 gives a larger box | As sent |
| `"format": "date"` | Calendar. The API takes `2027-01-31` | 31 January 2027 |
| `"enum": [...]` | List of choices. `default` is chosen at first | As sent |
| `"type": "number"` | Number. `maxDecimals` limits the decimals | 1,250.5 |
| `"type": "number", "money": true` | Number | With the decimals of the `currency` field |
| `"type": "array"` | Rows that can be added and removed | A table row each |

`title` sets the label. `locale` sets how the document writes dates and numbers, such as `en-GB` or `id-ID`.

`calculated` adds values that nobody types. They run in the order they are listed, and money is rounded after each one:

```json
"calculated": {
  "subtotal": { "title": "Subtotal", "sum": "items.amount" },
  "tax": { "title": "Tax", "percentOf": ["tax_rate", "subtotal"] },
  "total": { "title": "Total", "add": ["subtotal", "tax"] }
}
```

There is also `"multiply": ["quantity", "unit_price"]`. The website and the API share this code, in `shared/prepare.mjs`.

Placeholders take the formatting they have in Word:

| In Word | Result |
| --- | --- |
| `{customer_name}` | The value |
| `{#items}` … `{/items}` | Repeats a table row for each item |
| `{#notes}` … `{/notes}` | Shown only when `notes` is sent |

Every font used in a template must be in the converter image, otherwise another font replaces it and the layout can shift. Arial, Times New Roman, Courier New and Calibri have replacements of the same width. For Thai text, set the font for complex scripts to Tahoma, which Loma replaces.

This repository is public. Do not commit real customer data.
