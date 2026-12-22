# @dictamind/n8n-nodes-dictamind

This is an n8n community node. It lets you use [Dictamind](https://dictamind.fr) in your n8n workflows.

Dictamind is a voice notes app: you speak to your watch or iPhone, Dictamind transcribes the note and files it in a "brain". This package reads, searches and adds notes, and starts workflows when a new note arrives.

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

| Resource | Operation   | Description                                                                                  |
| -------- | ----------- | -------------------------------------------------------------------------------------------- |
| Note     | Get Recent  | Get the most recent notes, newest first (up to 50). Optional filter: recorded after a date. |
| Note     | Search      | Full-text search. Accents are ignored. Supports `"exact phrase"`, `-exclude` and `OR`.        |
| Note     | Get         | Get one note by its ID.                                                                      |
| Note     | Add         | Add a text note, with optional tags. The note is saved with the source `ai`.                 |
| Brain    | List        | List the brains of the connection (ID, name, context).                                      |
| Brain    | Get Profile | Name, context, number of notes, and dates of the first and last note.                       |

Each note is returned as one n8n item:

```json
{
	"id": "0b6f8a52-3c1d-4f6e-9a2b-7d4c1e5f8a90",
	"text": "Call the dentist on Monday to move the appointment",
	"source": "watch",
	"recorded_at": "2026-12-22T09:14:03+00:00",
	"duration_s": 4,
	"tags": [],
	"brain": "Personal"
}
```

The node can be used as a tool by the n8n AI Agent (`usableAsTool`).

### Dictamind Trigger node

**New Note** starts the workflow once for each new note, oldest first. It is a polling trigger: set the poll interval in the node. **We recommend 15 minutes or more.**

- When you activate the workflow, the trigger only remembers the notes that already exist. It does not replay them.
- Notes recorded offline (for example on a watch) can reach Dictamind later, with an older recording time. The **Lookback Window (Hours)** option (default: 24) makes the trigger check that many hours back, and each note is still emitted only once.
- One poll reads at most 50 notes. If more than 50 notes arrive between two polls, use a shorter interval.
- When you click **Fetch Test Event**, the trigger returns the latest note.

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

The node only accesses `https://mcp.dictamind.fr/v1`. It cannot change or delete notes.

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

### 4. Keep meeting notes in a brain

1. A trigger that receives meeting notes (for example a form or a webhook).
2. **Dictamind > Note > Add** with the text of the notes and the tags `meeting, work`.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Dictamind](https://dictamind.fr)
- [Dictamind documentation](https://dictamind.fr/docs/)

## Version history

### 0.1.0

First version: Note (Get Recent, Search, Get, Add), Brain (List, Get Profile), and the New Note polling trigger.
