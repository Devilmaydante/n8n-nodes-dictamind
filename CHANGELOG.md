# Changelog

## 0.3.0

- Note > Add: new optional Idempotency Key (Additional Fields). With the same key, Dictamind returns the note already added instead of adding it twice. Empty by default: nothing changes for existing workflows.
- Note > Add: the note has `duplicate: true` when Dictamind returns a note that was already added (same key, or same text in the same brain within 60 seconds).
- Note > Get: returns the 100 most recent updates of the note. When the note has more, `updates_omitted` gives the number of older updates. The description said "all its updates".
- Clear error messages for HTTP 429 (more than 120 requests per minute for one connection) and HTTP 503 (Dictamind temporarily unavailable).

## 0.2.1

- Package homepage now points to the Dictamind guide for n8n and Make: https://dictamind.fr/automatisations-n8n-make/

## 0.2.0

- New Note operations: Set State (with optional due date and superseding note), Set Kind, Add Update, Replace (new version of a note, the old one is archived), Archive, Unarchive, Trash (restorable for 30 days) and Restore.
- Set Kind: the Brain Default option removes the exception and gives the note the kind of its brain again.
- Set State: an empty Due Date keeps the current due date. Clear Due Date removes it.
- Get Recent and Search: new filters State, Overdue Only and Include Archived.
- Notes now include `kind`, `state`, `state_changed_at`, `due_at`, `superseded_by`, `archived_at` and `updates`. The fields are always present (null or empty when the server does not send them).
- Requires the Dictamind API with note lifecycle routes. With an older server, the new operations fail with "Not found".

## 0.1.2

- Published from GitHub Actions with npm trusted publishing (no stored token).

## 0.1.1

- Package author contact: contact@dictamind.fr.

## 0.1.0

- First version: Note (Get Recent, Search, Get, Add), Brain (List, Get Profile), New Note polling trigger.
