# @dictamind/n8n-nodes-dictamind

This is an n8n community node. It lets you use [Dictamind](https://dictamind.fr) in your n8n workflows.

Dictamind is a voice notes app: you speak to your watch or iPhone, Dictamind transcribes the note and files it in a "brain". This package reads, searches, adds and organizes notes (mark an action as done, sort ideas, add follow-ups, archive or trash a note), and starts workflows when a new note arrives.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- [Installation](#installation)
- [Operations](#operations)
- [Credentials](#credentials)
- [Compatibility](#compatibility)
- [Usage](#usage)
- [Example workflows](#example-workflows)
- [Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation. The package name is `@dictamind/n8n-nodes-dictamind`.

## Operations

### Dictamind node

| Resource | Operation   | Description                                                                                                           |
| -------- | ----------- | --------------------------------------------------------------------------------------------------------------------- |
| Note     | Get Recent  | Get the most recent notes, newest first (up to 50). Filters: recorded after a date, state, overdue, archived.         |
| Note     | Search      | Full-text search. Accents are ignored. Supports `"exact phrase"`, `-exclude` and `OR`. Same filters.                  |
| Note     | Get         | Get one note by its ID, with its 100 most recent updates.                                                             |
| Note     | Add         | Add a text note, with optional tags and idempotency key. The note is saved with the source `ai`.                      |
| Note     | Set State   | Change the state of a note (for example To Do to Done), with an optional due date (set or clear) or superseding note. |
| Note     | Set Kind    | Change the kind of one note (action, idea, info, entry), or Brain Default to use the kind of its brain again.         |
| Note     | Add Update  | Add a dated follow-up line under a note. The text of the note is never changed.                                       |
| Note     | Replace     | Write a new version of a note. The old note is archived and linked to the new one (`superseded_by`).                  |
| Note     | Archive     | Archive a note. It stays readable with Get, and with Include Archived.                                                |
| Note     | Trash       | Move a note to the trash. It can be restored for 30 days, then it is deleted.                                         |
| Note     | Restore     | Take a note out of the trash.                                                                                         |
| Note     | Unarchive   | Take a note out of the archive, so that it appears again in Get Recent and Search.                                    |
| Brain    | List        | List the brains of the connection (ID, name, context, kind).                                                          |
| Brain    | Get Profile | Name, kind, context, number of notes, and dates of the first and last note.                                           |

### Kinds and states

Each brain has a kind, and its notes get the matching kind by default. A single note can have another kind (**Set Kind**). The kind sets the states a note can have:

| Note kind | Brain kind | States (first one is the state at creation) |
| --------- | ---------- | ------------------------------------------- |
| `action`  | Actions    | `todo`, `done`, `dropped`                   |
| `idea`    | Ideas      | `raw`, `explore`, `kept`, `dropped`         |
| `info`    | Memory     | `current`, `superseded`                     |
| `entry`   | Journal    | no state                                    |

Dictamind rejects a state that does not exist for the kind of the note.

Each note is returned as one n8n item:

```json
{
	"id": "0b6f8a52-3c1d-4f6e-9a2b-7d4c1e5f8a90",
	"text": "Call the dentist on Monday to move the appointment",
	"source": "watch",
	"recorded_at": "2026-12-22T09:14:03+00:00",
	"duration_s": 4,
	"tags": [],
	"kind": "action",
	"state": "todo",
	"state_changed_at": "2026-12-22T09:14:03+00:00",
	"due_at": "2026-12-23T09:00:00+00:00",
	"superseded_by": null,
	"archived_at": null,
	"updates": [
		{
			"text": "Appointment moved to Thursday",
			"source": "ai",
			"created_at": "2026-12-22T10:02:11+00:00"
		}
	],
	"brain": "Personal"
}
```

Get Recent and Search return the last 5 updates of each note. Get returns the 100 most recent updates; when a note has more, `updates_omitted` gives the number of older updates that are not returned. **Replace** returns the new note, with the archived note in `replaced_note`.

The node can be used as a tool by the n8n AI Agent (`usableAsTool`). The descriptions of the write operations tell the agent to use them only when the user asks for it.

### Adding a note only once

**Add** has an optional **Idempotency Key** (Additional Fields): any unique string of up to 200 characters, for example `{{ $execution.id }}-{{ $itemIndex }}`. When the node runs again with the same key (a retry, or a workflow that is executed again), Dictamind returns the note already added, with `duplicate: true`, and does not add it a second time. A key can only be used for one note: the same key with another text or another brain is rejected.

Without a key, Dictamind still returns the existing note (`duplicate: true`) when the same text is added to the same brain again within 60 seconds.

### Limits and errors

- Dictamind accepts 120 requests per minute for one connection. Above that, the node fails with "Too many requests to Dictamind" (HTTP 429): wait a minute.
- When Dictamind is temporarily unavailable, the node fails with "Dictamind is temporarily unavailable" (HTTP 503): try again in a minute.

In both cases you can turn on **Retry On Fail** in the node settings (wait of 5000 ms or more). Set an **Idempotency Key** on **Add** so that a retry never adds the note twice.

### Dictamind Trigger node

**New Note** starts the workflow once for each new note, oldest first. It is a polling trigger: set the poll interval in the node. **We recommend 15 minutes or more.**

- When you activate the workflow, the trigger only remembers the notes that already exist. It does not replay them.
- Notes recorded offline (for example on a watch) can reach Dictamind later, with an older recording time. The **Lookback Window (Hours)** option (default: 24) makes the trigger check that many hours back, and each note is still emitted only once.
- One poll reads at most 50 notes. If more than 50 notes arrive between two polls, use a shorter interval.
- When you click **Fetch Test Event**, the trigger returns the latest note.
- A note written by **Replace** is a new note: the trigger emits it. Archived notes and notes in the trash are not emitted.

### Brains

A Dictamind connection gives access to one brain, or to "all my brains". You choose this when you connect.

- With a one-brain connection, every operation works on that brain. The **Brain Name or ID** field is ignored.
- With an "all my brains" connection, leave **Brain Name or ID** empty to work on all brains, or pick one brain. To **Add** a note when you have several brains, you must pick a brain.

## Credentials

The node uses **Dictamind OAuth2 API** credentials. You need a Dictamind account (iPhone and Apple Watch app).

1. In n8n, create a new **Dictamind OAuth2 API** credential.
2. Click **Connect**. There are no fields to fill in: n8n registers itself with Dictamind automatically (OAuth 2.1 with PKCE and dynamic client registration).
3. Sign in to Dictamind in the window that opens, and choose one brain or "all my brains".

If a request fails with "Dictamind refused the credential", open the credential and click **Connect** again.

The node only accesses `https://mcp.dictamind.fr/v1`. It never edits the text of a note in place: **Replace** archives the old note and writes a new version, and the old one stays readable. It never deletes a note for good: **Trash** keeps the note restorable for 30 days.

## Compatibility

- Requires an n8n version whose OAuth2 credentials support dynamic client registration (added to n8n in October 2025).
- The package has no runtime dependencies.

## Usage

- **Search before acting**: use **Note > Search** with an expression such as `{{ $json.customerName }}` to find what you said about a customer.
- **Save AI output to a brain**: use **Note > Add** after an AI step, for example to keep a daily summary.
- **AI Agent tool**: connect the Dictamind node to an AI Agent so it can read your notes when you ask questions.

## Example workflows

### 1. Send each new voice note to Slack

1. **Dictamind Trigger** (New Note, poll every 15 minutes).
2. **Slack > Send Message** with the text `{{ $json.brain }}: {{ $json.text }}`.

### 2. Turn notes tagged as tasks into to-dos

1. **Dictamind Trigger** (New Note).
2. **If**: `{{ $json.text.toLowerCase().startsWith('todo') }}`.
3. **Todoist > Create Task** (or any task app) with the content `{{ $json.text }}`.

### 3. Weekly digest by email

1. **Schedule Trigger** (every Monday at 8:00).
2. **Dictamind > Note > Get Recent**, Limit 50, Recorded After `{{ $now.minus({ days: 7 }).toISO() }}`.
3. **Aggregate** the `text` field, then summarize it with an AI node.
4. **Send Email** with the summary.

### 4. Daily reminder of overdue actions

1. **Schedule Trigger** (every day at 8:00).
2. **Dictamind > Note > Get Recent**, Overdue Only on.
3. **Send Email** or **Telegram** with the list of `{{ $json.text }}`.

### 5. Close an action from another app

1. A trigger from your task app (for example a webhook when a task is completed) that carries the Dictamind note ID.
2. **Dictamind > Note > Set State** with the state Done.

### 6. Keep meeting notes in a brain

1. A trigger that receives meeting notes (for example a form or a webhook).
2. **Dictamind > Note > Add** with the text of the notes and the tags `meeting, work`.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Dictamind](https://dictamind.fr)
- [Dictamind documentation](https://dictamind.fr/docs/)

## Version history

### 0.3.0

Add: optional Idempotency Key. Get: the 100 most recent updates, and `updates_omitted`. Clear messages for the request limit (429) and for a temporarily unavailable server (503).

### 0.2.0

Note lifecycle: Set State, Set Kind, Add Update, Replace, Archive, Unarchive, Trash, Restore; filters State, Overdue Only and Include Archived; notes include `kind`, `state`, `due_at`, `updates` and the other lifecycle fields.

### 0.1.0

First version: Note (Get Recent, Search, Get, Add), Brain (List, Get Profile), and the New Note polling trigger.
