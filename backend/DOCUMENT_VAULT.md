# Document Vault storage

The Document Vault API is mounted at `/api/document-vault`. File content is never
served from a public URL; reads go through authenticated, company-scoped API
routes.

For production, configure a private S3-compatible bucket with:

- `DOCUMENT_VAULT_S3_BUCKET`
- `DOCUMENT_VAULT_S3_ENDPOINT_URL`
- `DOCUMENT_VAULT_S3_ACCESS_KEY_ID`
- `DOCUMENT_VAULT_S3_SECRET_ACCESS_KEY`
- `DOCUMENT_VAULT_S3_REGION` (optional; defaults to `auto`)

Keep public access blocked on the bucket and configure its own retention,
versioning, and backup policy. If no bucket is configured, files are stored in
`backend/data/document-vault`; set `DOCUMENT_VAULT_STORAGE_DIR` to a persistent
private volume and back that volume up separately. MongoDB snapshots do not
include this local file directory.

Uploads currently allow PDF, DOC/DOCX, XLS/XLSX, CSV, JPG, and PNG, up to 25 MB
per file. Document Intelligence currently searches names, categories, tags, and
descriptions only. Document contents are not extracted or sent to an AI service.
The default document categories are `FILES FOR THE WORKERS`,
`STOCK CHECKING RECORDS`, and `PERSONAL`. Company owners and administrators
can add company-scoped categories from the Document Vault; documents can use
either a default category or one created for their company.
Expiration offsets create personal reminders in the existing calendar reminder service
reminder collection and scheduler.
