# SBNC Name Tag Generator

A Google Apps Script web app that generates printable name tag documents for Newcomers Club events by pulling attendee data from Wild Apricot.

## How It Works

1. The user opens the web app and selects an upcoming event from a dropdown
2. The app fetches all confirmed/pending registrants for that event from the Wild Apricot API
3. It copies a Google Docs template, fills in the name badge placeholders with attendee names sorted by last name, and saves the document to a shared Drive folder
4. The user gets a direct link to open (and print) the finished document

## Files

| File | Purpose |
|---|---|
| `Code.gs` | Server-side Apps Script: API auth, data fetching, document generation |
| `Dialog.html` | Frontend UI: event dropdown, generate button, status/spinner, success state |

## Setup

### Prerequisites

- A Wild Apricot account with API access enabled
- A Google Drive folder for generated documents
- A Google Doc name tag template (see [Template Format](#template-format) below)
- A Google Apps Script project with this code deployed as a **Web App**

### Configuration

Edit the four constants at the top of `Code.gs`:

```javascript
const WA_ACCOUNT_ID = '...';         // Your Wild Apricot Account ID
const WA_API_KEY = '...';            // Your Wild Apricot API key
const DESTINATION_FOLDER_ID = '...'; // Google Drive folder ID for output files
const TEMPLATE_DOC_ID = '...';       // Google Doc template file ID
```

### Deployment

In the Apps Script editor, go to **Deploy → New deployment**, choose **Web App**, and set:
- **Execute as:** Me
- **Who has access:** Anyone within your organization (or as appropriate)

## Template Format

The Google Doc template must contain a table where each name badge cell includes these exact placeholder strings:

```
«First_name»
«Last_name»
«Label»
«Next Record»
```

The script counts how many cells contain `«First_name»` to determine badge capacity per page, then duplicates table rows as needed to accommodate all registrants. Unused badge slots on the last page are cleared.

The "Label" field maps to a custom Wild Apricot registration field named `Label`. First and last name are pulled from registration fields named `First name` and `Last name`, with a fallback to the contact's display name if those fields are absent.

### "Include where moved from" (beta)

The dialog has a checkbox, off by default, that overlays the `«Label»` line with each registrant's Contact-level custom field `Previous place of residence:` instead of the registration-level `Label` field. Since this reuses the existing `«Label»` placeholder, no template changes are required to try it. It costs one extra Wild Apricot API call per unique contact (a `GET /Contacts/{id}` lookup), and the overlaid text is rendered smaller than the name by default, shrinking further if the place name is long — see `LABEL_DEFAULT_SCALE` and `LABEL_FONT_SCALE_STEPS` in `Code.gs`.

### Board position / committee chair detection (always on)

Every time name tags are generated for an event, each registrant's name is checked against the rosters of board positions and committee chairs so their badge shows that title instead of whatever would otherwise be on the `«Label»` line. This takes priority over "moved from" above — if a registrant has a title and has "moved from" checked, their badge shows the title, not their previous location. A board title takes priority over a committee chair name, since the same person can hold both (e.g. the VP of Activities also chairs a committee) — in that case the board title wins.

Neither is modeled as a field on the member's own contact record. Instead, each board position / committee is its own Admin-level WA Contact, and the actual person(s) currently holding it are listed by name (one per line) in a custom field called `Board or Chair member names`:
- **Committee chairs**: `LastName` is exactly `Event_Chair`, `FirstName` is the committee name (e.g. "Water Sports").
- **Board positions**: `LastName` is `BoardMember` followed by a letter (e.g. `BoardMember E`), `FirstName` is the position title (e.g. "VP Activities").

`getTitleLookups()` in `Code.gs` builds a name → title lookup for each from these placeholder contacts (splitting co-chairs/co-officers into separate entries), and `generateNametagsDocument()` matches each registrant against both by normalized first+last name, preferring the board lookup. A registrant whose name doesn't match either is unaffected.

## Wild Apricot API Notes

- Authentication uses the client credentials flow: the API key is base64-encoded as `APIKEY:<key>` and exchanged for a short-lived Bearer token
- Events are fetched with pagination (100 per page) and filtered to exclude canceled events and events with zero registrants
- All dates are formatted in **America/Los_Angeles** (Pacific Time) to avoid UTC offset display bugs
- Registrations with status `Canceled` or `CanceledWithRefund` are excluded from name tags

## Testing

Two test functions can be run directly in the Apps Script editor:

- `testAuthentication()` — verifies your API key returns a valid token
- `testFetchRegistrants()` — fetches registrants for the hardcoded event ID in that function (update `testEventId` before running)
- `testMailMerge()` — runs the full document generation for the hardcoded event ID
- `testGetTitleLookups()` — fetches the current board position and committee chair rosters and logs each matched name alongside their title
