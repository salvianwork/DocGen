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
| `POST /v1/templates/inspect` | The fields in a Word file. The body is `{"docx": "<base64>"}`. Add `"template": "<name>"` to keep the choices saved for that template and mark new fields with `isNew` |
| `POST /v1/templates` | Saves a template. The body is `{"title": "...", "docx": "<base64>", "fields": [...]}`. `fields` is optional and has the form that `inspect` returns |
| `GET /v1/templates/{name}/docx` | The Word file |
| `PUT /v1/templates/{name}/docx` | Replaces the Word file. The body is `{"docx": "<base64>", "fields": [...]}`. `fields` is optional and only used for uploaded templates |
| `DELETE /v1/templates/{name}/docx` | Goes back to the original Word file of a built-in template |
| `DELETE /v1/templates/{name}` | Deletes an uploaded template |
| `POST /v1/documents` | The PDF. The body is `{"template": "invoice", "data": {...}}`, up to 1 MB |

Errors are JSON: `{"error": {"code": "...", "message": "..."}}`.

| Status | Code | Meaning |
| --- | --- | --- |
| 400, 413, 415 | `bad_request` | The request is not valid JSON, is too large, or lacks `template` or `data` |
| 401 | `login_needed` | Log in or send the access key |
| 404 | `unknown_template` | No template has that name |
| 403 | `built_in` | Built-in templates cannot be deleted |
| 409 | `title_taken` | Another template has this title |
| 409 | `no_original` | An uploaded template has no original to go back to |
| 422 | `invalid_template` | `error.problems` lists what is wrong in the Word file |
| 422 | `invalid_data` | `error.fields` lists each field to fix |
| 503 | `busy` | Too many documents at once. Try again after the seconds in `Retry-After` |
| 500 | `generation_failed` | The PDF could not be made |

The API fills the template. A separate converter, which has no internet access, turns it into a PDF. It makes 2 PDFs at a time and lets 20 more wait.

## Upload a template

Choose "Upload template" on the website and pick a `.docx` file of up to 10 MB. DocGen finds the placeholders, suggests a kind for each field, and makes a test PDF before it saves. Placeholder names can have letters, digits, spaces and underscores, and start with a letter.

Uploaded templates print dates and numbers the Indonesian way and have no calculated values. A list or a conditional part inside another one is not supported. Only upload Word files you trust.

With Docker, uploads are kept in the `templates` volume. Updates and restarts keep it, but `docker compose down -v` deletes it. Without Docker, they are in `data/`, or in `DOCGEN_DATA_DIR` if you set it.

## Conditional parts

`{#paid}PAID{/paid}` is printed when a rule holds, and `{^paid}NOT PAID{/paid}` when it does not. The Word file only marks the part. The rule is chosen on the website, for example "total more than 5,000,000", and is saved with the template. A part without a rule becomes a checkbox in the form.

A `{#name}` with fields in it can also be a list, so DocGen treats it as one until you choose "Bagian bersyarat". It knows that a part without fields, or with a `{^name}`, is conditional.

A field that is only used in a conditional part is hidden in the form, and not required, while that part is left out. "Kolom dan aturan" changes kinds and rules without opening the document. For the built-in invoice it is called "Aturan tampil", and rules can use calculated values such as the total.

In the API, `fields` describes a part as:

```json
{ "name": "stamp", "part": true, "rule": { "field": "total", "is": "more", "value": 5000000 } }
```

| `is` | For |
| --- | --- |
| `more`, `atLeast`, `less`, `atMost` | Numbers and dates |
| `equal`, `notEqual` | Numbers, dates, choices and text |
| `filled`, `empty` | Every field, without a `value`. For a checkbox: ticked or not |

An empty field only passes `empty` and `notEqual`. A rule can use fields outside lists and conditional parts. A field with `"kind": "choice"` needs `"options": ["...", "..."]`. In the schema, rules are in `conditions`; a field's `shownIn` lists its parts, and `requiredWhenShown` replaces `required` for it.

The website explains all of this in Indonesian under "Panduan" (`web/src/Guide.tsx`). Keep it up to date when a feature changes.

## Edit a template on the website

"Edit template" opens the Word file in an editor on the page. It changes text, fonts, tables, pictures, headers and page setup. "Sisipkan penanda" adds a placeholder at the cursor. Before it saves, DocGen makes a test PDF, and keeps the earlier file if that fails.

- **Uploaded template:** new placeholders become new fields. You choose their kind before saving.
- **Built-in template:** it can only use the placeholders its form has, and new conditional parts. The edited file is kept with the uploads, so an update of DocGen does not change it. "Kembalikan ke versi asli" goes back to the file that comes with DocGen.

The editor is [docx-editor](https://github.com/eigenpal/docx-editor) (Apache 2.0). It runs in the browser and sends nothing to other servers. Saving replaces the earlier Word file, so download a copy first when you need to keep it.

## Built-in templates

Each folder in `templates/` is one document type that comes with DocGen:

- `template.docx`: the layout. Edit it in Word.
- `schema.json`: the fields it needs.
- `sample.json`: made-up data for testing.

The website builds its form from `schema.json`. A field can be:

| In the schema | In the form | Printed as |
| --- | --- | --- |
| `"type": "string"` | Text. A `maxLength` above 200 gives a larger box | As sent |
| `"format": "date"` | Calendar. The API takes `2027-01-31` | 31 Januari 2027 |
| `"enum": [...]` | List of choices. `default` is chosen at first | As sent |
| `"type": "number"` | Number. `maxDecimals` limits the decimals | 1.250,5 |
| `"type": "number", "money": true` | Number | With the decimals of the `currency` field |
| `"type": "boolean"` | Checkbox | Nothing. Use `{#name}` … `{/name}` |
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

The other rules:

| Rule | Result |
| --- | --- |
| `"multiply": ["quantity", "unit_price"]` | One times the other |
| `"subtract": ["subtotal", "discount"]` | The first minus the others. DocGen refuses the data if that is less than 0 |
| `"includedPercent": ["tax_rate", "total"]` | The tax inside an amount that already includes it |

In `add` and `subtract`, only the first value has to be there. A rule can also have `"if"` or `"unless"` with the name of a checkbox, `"hideZero": true` to print nothing for 0, and `"hidden": true` to keep it out of the form.

The invoice takes discounts off the subtotal, adds shipping, and charges tax on the result. With `tax_included`, the total stays the same and the invoice shows how much of it is tax. The website and the API share this code, in `shared/prepare.mjs`.

Placeholders take the formatting they have in Word:

| In Word | Result |
| --- | --- |
| `{customer_name}` | The value |
| `{#items}` … `{/items}` | Repeats a table row for each item |
| `{#notes}` … `{/notes}` | Shown only when `notes` is sent |
| `{^notes}` … `{/notes}` | Shown only when `notes` is not sent |

Every font used in a template must be in the converter image, otherwise another font replaces it and the layout can shift. Arial, Times New Roman, Courier New and Calibri have replacements of the same width. For Thai text, set the font for complex scripts to Tahoma, which Loma replaces.

This repository is public. Do not commit real customer data.
