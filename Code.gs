// --- CONFIGURATION ---
// Replace the values below with your actual Account ID and API Key inside the quotes
const WA_ACCOUNT_ID = '';
const WA_API_KEY = '';
const DESTINATION_FOLDER_ID = '';
const TEMPLATE_DOC_ID = '';

// --- WEB APP FRONT DOOR ---
function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('Dialog')
      .setTitle('Club Nametag Generator')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// --- AUTHENTICATION ---
// This function trades your API key for a temporary access token
function getAccessToken() {
  const url = 'https://oauth.wildapricot.org/auth/token';

  // Wild Apricot requires "APIKEY:" added to the front of the key before encoding
  const encodedKey = Utilities.base64Encode('APIKEY:' + WA_API_KEY);

  const options = {
    'method': 'post',
    'headers': {
      'Authorization': 'Basic ' + encodedKey,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    'payload': 'grant_type=client_credentials&scope=auto'
  };

  try {
    const response = UrlFetchApp.fetch(url, options);
    const data = JSON.parse(response.getContentText());
    return data.access_token;
  } catch (error) {
    Logger.log('Error getting token: ' + error);
    return null;
  }
}

// --- TESTING ---
// Run this function to test your connection
function testAuthentication() {
  const token = getAccessToken();
  if (token) {
    Logger.log('Success! Your secure access token is: ' + token.substring(0, 15) + '...');
  } else {
    Logger.log('Failed to get token. Double-check your API Key and Account ID.');
  }
}

// --- DATA FETCHING ---
// Fetches the list of registrants for a specific event
function getEventRegistrants(eventId) {
  const token = getAccessToken();

  if (!token) {
    Logger.log('Could not get access token. Cannot fetch registrants.');
    return null;
  }

  // The WA API endpoint for event registrations (base URL; $top/$skip appended in the loop)
  const baseUrl = 'https://api.wildapricot.org/v2.2/accounts/' + WA_ACCOUNT_ID + '/EventRegistrations?eventId=' + eventId;

  const options = {
    'method': 'get',
    'headers': {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json'
    }
  };

  let allRegistrants = [];
  let skip = 0;
  const top = 100;
  let keepFetching = true;

  try {
    // --- PAGINATION LOOP ---
    // EventRegistrations is capped at 100 records per request by the WA API,
    // so we must keep requesting with an increasing $skip until a short page comes back.
    while (keepFetching) {
      const url = baseUrl + '&$top=' + top + '&$skip=' + skip;
      const response = UrlFetchApp.fetch(url, options);
      const batch = JSON.parse(response.getContentText()) || [];

      allRegistrants = allRegistrants.concat(batch);

      if (batch.length === top) {
        skip = skip + top;
      } else {
        keepFetching = false;
      }
    }

    return allRegistrants;
  } catch (error) {
    Logger.log('Error fetching registrants: ' + error);
    return null;
  }
}

// --- TESTING THE FETCH ---
function testFetchRegistrants() {
  // REPLACE this number with a real Event ID from your Wild Apricot account
  const testEventId = 'YOUR_EVENT_ID_HERE';

  const registrants = getEventRegistrants(testEventId);

  if (registrants && registrants.length > 0) {
    Logger.log('Success! Found ' + registrants.length + ' registrants for this event.');

    // Log the first person's name to prove we got the actual data
    const firstPersonInfo = registrants[0].Contact;
    if (firstPersonInfo) {
       Logger.log('First registrant found: ' + firstPersonInfo.Name);
    }
  } else if (registrants && registrants.length === 0) {
    Logger.log('The API call worked, but there are 0 registrants for this event. Try a different Event ID.');
  } else {
    Logger.log('Failed to fetch data. Check your Event ID and try again.');
  }
}

// --- FETCH UPCOMING EVENTS (PAGINATED) ---
function getUpcomingEvents() {
  const token = getAccessToken();
  if (!token) return [];

  // Format today's date explicitly in Pacific Time to fix the UTC offset bug
  const today = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');

  // Base URL with filter and sort (we will append $top and $skip in the loop)
  const baseUrl = 'https://api.wildapricot.org/v2.2/accounts/' + WA_ACCOUNT_ID + '/Events?$filter=StartDate ge ' + today + '&$orderby=StartDate asc';

  const options = {
    'method': 'get',
    'headers': {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json'
    }
  };

  let allEvents = [];
  let skip = 0;
  const top = 100;
  let keepFetching = true;

  try {
    // --- PAGINATION LOOP ---
    while (keepFetching) {
      // Append pagination parameters to the base URL
      const url = baseUrl + '&$top=' + top + '&$skip=' + skip;

      const response = UrlFetchApp.fetch(url, options);
      const data = JSON.parse(response.getContentText());

      const eventsBatch = data.Events || [];

      // Merge this batch into our master list
      allEvents = allEvents.concat(eventsBatch);

      // If the batch we just got is exactly 100, there might be more.
      // Increase the skip counter and loop again.
      if (eventsBatch.length === top) {
        skip = skip + top;
      } else {
        // If we got less than 100, we've hit the end of the list. Stop looping.
        keepFetching = false;
      }
    }

    // --- FILTERING LOGIC ---
    let filteredEvents = allEvents.filter(e => {
      const lowerName = e.Name.toLowerCase();
      const isNotCanceled = !lowerName.startsWith('canceled') && !lowerName.startsWith('cancelled');

      // Look at BOTH Confirmed and Pending registrations
      const confirmed = e.ConfirmedRegistrationsCount || 0;
      const pending = e.PendingRegistrationsCount || 0;
      const hasRegistrants = (confirmed + pending) > 0;

      return isNotCanceled && hasRegistrants;
    });
    // ---------------------------

    // Sort events by date ascending (soonest first)
    filteredEvents.sort((a, b) => new Date(a.StartDate) - new Date(b.StartDate));

    // Map to a simpler format for our dropdown UI
    return filteredEvents.map(e => ({
      id: e.Id,
      name: e.Name,
      // FORCE the display date to remain in Pacific Time
      date: Utilities.formatDate(new Date(e.StartDate), 'America/Los_Angeles', 'M/d/yyyy')
    }));

  } catch (error) {
    Logger.log('Error fetching events: ' + error);
    return [];
  }
}

// --- NAME TAG FONT SCALING ---
// Combined first+last character count -> fraction of the template's base font size.
// Tune these thresholds against the real template if names still overflow or shrink too eagerly.
const NAME_FONT_SCALE_STEPS = [
  { maxLength: 12, scale: 1 },
  { maxLength: 16, scale: 0.90 },
  { maxLength: 20, scale: 0.80 },
  { maxLength: Infinity, scale: 0.6 }
];

function getNameFontScale(combinedNameLength) {
  const step = NAME_FONT_SCALE_STEPS.find(s => combinedNameLength <= s.maxLength);
  return step.scale;
}

// Finds `substring` inside `fullString` and shrinks just that range on the
// given Text element, leaving the rest of the cell (e.g. the Label) untouched.
function shrinkSubstring(textElement, fullString, substring, newSize) {
  if (!substring) return;
  const start = fullString.indexOf(substring);
  if (start < 0) return;
  textElement.setFontSize(start, start + substring.length - 1, newSize);
}

// --- "MOVED FROM" LABEL (BETA) ---
// Opt-in feature: overlays the «Label» line with each registrant's
// Wild Apricot Contact-level "Previous place of residence" field instead of
// whatever the event's own "Label" registration field holds.
const MOVED_FROM_FIELD_NAME = 'Previous place of residence:';

// The moved-from line defaults to smaller than the name, then shrinks further
// if the place name itself runs long.
const LABEL_DEFAULT_SCALE = 0.75;
const LABEL_FONT_SCALE_STEPS = [
  { maxLength: 18, scale: 1 },
  { maxLength: 26, scale: 0.85 },
  { maxLength: 34, scale: 0.7 },
  { maxLength: Infinity, scale: 0.55 }
];

function getLabelFontScale(labelLength) {
  const step = LABEL_FONT_SCALE_STEPS.find(s => labelLength <= s.maxLength);
  return step.scale;
}

// "Previous place of residence" lives on the Contact record, not on
// EventRegistrations, so it costs one extra API call per unique contact.
function getMovedFromValues(contactIds) {
  const token = getAccessToken();
  if (!token) return {};

  const options = {
    'method': 'get',
    'headers': {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json'
    }
  };

  const values = {};
  contactIds.forEach(contactId => {
    try {
      const url = 'https://api.wildapricot.org/v2.2/accounts/' + WA_ACCOUNT_ID + '/Contacts/' + contactId;
      const response = UrlFetchApp.fetch(url, options);
      const contact = JSON.parse(response.getContentText());
      const field = (contact.FieldValues || []).find(f => f.FieldName === MOVED_FROM_FIELD_NAME);
      values[contactId] = (field && field.Value) || '';
    } catch (error) {
      Logger.log('Error fetching contact ' + contactId + ': ' + error);
      values[contactId] = '';
    }
  });

  return values;
}

// --- COMMITTEE CHAIR / BOARD POSITION DETECTION ---
// Both board positions and committee chairs are modeled in Wild Apricot as
// placeholder Admin-level Contacts rather than as a field on the real member:
//   - Committee chairs: LastName is exactly "Event_Chair", FirstName is the
//     committee name (e.g. "Water Sports").
//   - Board positions: LastName is "BoardMember " followed by a letter (e.g.
//     "BoardMember E"), FirstName is the position title (e.g. "VP Activities").
// In both cases the actual person(s) holding the position are listed by name in
// a custom field called "Board or Chair member names" - multiple co-chairs/
// co-officers are separated by a newline within that field.
// (See wa-dev/wild-apricot-tools/CLAUDE.md's "Committee tagging" notes for the
// same Event_Chair contact pattern used to look up committee email addresses.)
const COMMITTEE_CHAIR_LASTNAME = 'Event_Chair';
const BOARD_POSITION_LASTNAME_PREFIX = 'BoardMember ';
const PERSON_NAMES_FIELD_NAME = 'Board or Chair member names';

// Fetches every active contact (paginated, $async=false to skip the ResultId polling
// dance - see wa-dev/wild-apricot-tools/CLAUDE.md's API quirks section).
function fetchAllActiveContacts(token) {
  const baseUrl = 'https://api.wildapricot.org/v2.2/accounts/' + WA_ACCOUNT_ID +
      '/contacts?$async=false&$filter=' + encodeURIComponent("Status eq 'Active'");

  const options = {
    'method': 'get',
    'headers': {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json'
    }
  };

  let allContacts = [];
  let skip = 0;
  const top = 100;
  let keepFetching = true;

  while (keepFetching) {
    const url = baseUrl + '&$top=' + top + '&$skip=' + skip;
    const response = UrlFetchApp.fetch(url, options);
    const data = JSON.parse(response.getContentText());
    const batch = data.Contacts || [];

    allContacts = allContacts.concat(batch);

    if (batch.length === top) {
      skip = skip + top;
    } else {
      keepFetching = false;
    }
  }

  return allContacts;
}

// The contacts list endpoint doesn't reliably return custom FieldValues, so each
// matched Event_Chair contact needs its own full lookup (same approach as getMovedFromValues).
function fetchContactById(contactId, token) {
  const url = 'https://api.wildapricot.org/v2.2/accounts/' + WA_ACCOUNT_ID + '/contacts/' + contactId;
  const options = {
    'method': 'get',
    'headers': {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json'
    }
  };
  const response = UrlFetchApp.fetch(url, options);
  return JSON.parse(response.getContentText());
}

function getContactFieldValue(contact, fieldName) {
  const field = (contact.FieldValues || []).find(f => f.FieldName === fieldName);
  return (field && field.Value) || '';
}

// Lowercases/trims/collapses whitespace so "Jane   Doe" and "jane doe" compare equal.
function normalizeNameForMatch(str) {
  return (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Builds a { normalizedFullName: title } lookup from a set of placeholder
// contacts' "Board or Chair member names" field (title = each placeholder
// contact's FirstName), splitting multiple names per contact into separate entries.
function buildTitleLookup(placeholderContacts, token) {
  const lookup = {};

  placeholderContacts.forEach(contact => {
    try {
      const fullContact = fetchContactById(contact.Id, token);
      const namesValue = getContactFieldValue(fullContact, PERSON_NAMES_FIELD_NAME);
      const title = contact.FirstName || '';

      namesValue.split(/\r\n|\r|\n/).forEach(rawName => {
        const name = normalizeNameForMatch(rawName);
        if (name) lookup[name] = title;
      });
    } catch (error) {
      Logger.log('Error fetching placeholder contact ' + contact.Id + ': ' + error);
    }
  });

  return lookup;
}

// Fetches the active contacts once and builds both the committee-chair and
// board-position lookups from that single list.
function getTitleLookups() {
  const token = getAccessToken();
  if (!token) return { chairLookup: {}, boardLookup: {} };

  let allContacts;
  try {
    allContacts = fetchAllActiveContacts(token);
  } catch (error) {
    Logger.log('Error fetching active contacts: ' + error);
    return { chairLookup: {}, boardLookup: {} };
  }

  const chairContacts = allContacts.filter(c => (c.LastName || '') === COMMITTEE_CHAIR_LASTNAME);
  const boardContacts = allContacts.filter(c => (c.LastName || '').indexOf(BOARD_POSITION_LASTNAME_PREFIX) === 0);

  return {
    chairLookup: buildTitleLookup(chairContacts, token),
    boardLookup: buildTitleLookup(boardContacts, token)
  };
}

// --- TESTING THE LOOKUPS ---
function testGetTitleLookups() {
  const { chairLookup, boardLookup } = getTitleLookups();
  Logger.log('Found ' + Object.keys(boardLookup).length + ' board position name(s):');
  Object.keys(boardLookup).forEach(name => Logger.log(name + ' -> ' + boardLookup[name]));
  Logger.log('Found ' + Object.keys(chairLookup).length + ' chair name(s):');
  Object.keys(chairLookup).forEach(name => Logger.log(name + ' -> ' + chairLookup[name]));
}

// --- DOCUMENT GENERATION ---
function generateNametagsDocument(eventId, includeMovedFrom) {
  Logger.log('Fetching registrants for Event: ' + eventId);
  let rawRegistrants = getEventRegistrants(eventId);

  if (!rawRegistrants || rawRegistrants.length === 0) {
    Logger.log('No registrants found or error fetching data. Aborting.');
    return;
  }

  // 1. Filter out canceled registrations
  rawRegistrants = rawRegistrants.filter(r => r.Status !== 'Canceled' && r.Status !== 'CanceledWithRefund');

  // 2. Pre-process to extract names for easy sorting
  let processedRegistrants = rawRegistrants.map(person => {
    let firstName = '';
    let lastName = '';
    let labelText = '';

    if (person.RegistrationFields) {
       const fNameField = person.RegistrationFields.find(f => f.FieldName === 'First name');
       if (fNameField) firstName = fNameField.Value || '';

       const lNameField = person.RegistrationFields.find(f => f.FieldName === 'Last name');
       if (lNameField) lastName = lNameField.Value || '';

       const labelField = person.RegistrationFields.find(f => f.FieldName === 'Label');
       if (labelField) labelText = labelField.Value || '';
    }

    if (!firstName && !lastName && person.Contact && person.Contact.Name) {
        const nameParts = person.Contact.Name.split(' ');
        firstName = nameParts[0] || '';
        lastName = nameParts.slice(1).join(' ') || '';
    }

    const contactId = person.Contact && person.Contact.Id;

    return { firstName, lastName, labelText, contactId };
  });

  // 3. Sort alphabetically by last name (ignoring uppercase/lowercase)
  processedRegistrants.sort((a, b) => {
    const nameA = a.lastName.trim().toLowerCase();
    const nameB = b.lastName.trim().toLowerCase();
    if (nameA < nameB) return -1;
    if (nameA > nameB) return 1;
    return 0;
  });

  // 3b. Beta: overlay the Label with each person's "moved from" Contact field
  if (includeMovedFrom) {
    const uniqueContactIds = [...new Set(processedRegistrants.map(p => p.contactId).filter(Boolean))];
    const movedFromValues = getMovedFromValues(uniqueContactIds);
    processedRegistrants.forEach(p => {
      p.labelText = movedFromValues[p.contactId] || '';
    });
  }

  // 3c. Board positions and committee chairs show their title on the Label line
  // instead - this takes priority over "moved from" above, so a badge never shows
  // a previous location when a title is available. A person can hold both a board
  // position and a committee chair (e.g. the VP of Activities also chairing the
  // Pickleball committee), so the board title wins when both match.
  const { chairLookup, boardLookup } = getTitleLookups();
  processedRegistrants.forEach(p => {
    const key = normalizeNameForMatch(p.firstName + ' ' + p.lastName);
    if (boardLookup[key]) {
      p.labelText = boardLookup[key];
    } else if (chairLookup[key]) {
      p.labelText = chairLookup[key];
    }
  });

  Logger.log('Found ' + processedRegistrants.length + ' active registrants. Creating document...');

  // 4. Create a copy of the template
  const folder = DriveApp.getFolderById(DESTINATION_FOLDER_ID);
  const template = DriveApp.getFileById(TEMPLATE_DOC_ID);

  // Force the generated file name to respect Pacific Time as well
  const safeDateString = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'M/d/yyyy');
  const newFileName = 'Nametags - Event ' + eventId + ' - ' + safeDateString;
  const newFile = template.makeCopy(newFileName, folder);

  // 5. Open the new document to edit it
  const doc = DocumentApp.openById(newFile.getId());
  const body = doc.getBody();

  // 6. Find the table in the template
  const tables = body.getTables();
  if (tables.length === 0) {
    Logger.log('Error: Could not find a table in your template document.');
    return;
  }

  const masterTable = tables[0];

  // Count actual badges in the template, ignoring spacer cells
  let badgesPerTable = 0;
  for (let r = 0; r < masterTable.getNumRows(); r++) {
    const row = masterTable.getRow(r);
    for (let c = 0; c < row.getNumCells(); c++) {
      if (row.getCell(c).getText().includes('«First_name»')) {
        badgesPerTable++;
      }
    }
  }

  if (badgesPerTable === 0) {
    Logger.log('Error: Could not find any cells containing «First_name» in the template.');
    return;
  }

  // 7. Extend the master table instead of duplicating it
  const totalTablesNeeded = Math.ceil(processedRegistrants.length / badgesPerTable);

  if (totalTablesNeeded > 1) {
    const originalRows = [];
    for (let r = 0; r < masterTable.getNumRows(); r++) {
      originalRows.push(masterTable.getRow(r).copy());
    }

    for (let i = 1; i < totalTablesNeeded; i++) {
      for (let r = 0; r < originalRows.length; r++) {
        masterTable.appendTableRow(originalRows[r].copy());
      }
    }
  }

  // 8. Loop through all tables, rows, and cells to insert data
  const allTables = body.getTables();
  let registrantIndex = 0;

  for (let t = 0; t < allTables.length; t++) {
    const table = allTables[t];
    for (let r = 0; r < table.getNumRows(); r++) {
      const row = table.getRow(r);
      for (let c = 0; c < row.getNumCells(); c++) {
        const cell = row.getCell(c);
        const cellText = cell.getText();

        // Only process the cell if it's an actual badge
        if (cellText.includes('«First_name»')) {

          if (registrantIndex < processedRegistrants.length) {
            // We have a registrant for this badge!
            const person = processedRegistrants[registrantIndex];

            // Read the template's own font size off the placeholder before we
            // overwrite it, so shrinking scales relative to whatever size the
            // badge actually uses instead of a hardcoded point value.
            const cellTextBefore = cell.editAsText();
            const placeholderIndex = cellTextBefore.getText().indexOf('«First_name»');
            const baseFontSize = placeholderIndex >= 0 ? cellTextBefore.getFontSize(placeholderIndex) : null;

            // Replace the text in this specific cell
            cell.replaceText('«First_name»', person.firstName);
            cell.replaceText('«Last_name»', person.lastName);
            cell.replaceText('«Label»', person.labelText);

            // Clean up the «Next Record» placeholder
            cell.replaceText('«Next Record»', '');

            // Long names can overflow the badge and throw off row alignment,
            // so shrink just the name text (not the Label) when it runs long.
            if (baseFontSize) {
              const scale = getNameFontScale(person.firstName.length + person.lastName.length);
              if (scale < 1) {
                const newSize = Math.round(baseFontSize * scale);
                const cellTextAfter = cell.editAsText();
                const fullCellString = cellTextAfter.getText();
                shrinkSubstring(cellTextAfter, fullCellString, person.firstName, newSize);
                shrinkSubstring(cellTextAfter, fullCellString, person.lastName, newSize);
              }
            }

            // The label line (moved-from text or committee name) defaults smaller
            // than the name, and shrinks further still if it runs long.
            if (person.labelText && baseFontSize) {
              const labelScale = LABEL_DEFAULT_SCALE * getLabelFontScale(person.labelText.length);
              const labelFontSize = Math.round(baseFontSize * labelScale);
              const cellTextForLabel = cell.editAsText();
              shrinkSubstring(cellTextForLabel, cellTextForLabel.getText(), person.labelText, labelFontSize);
            }

            registrantIndex++;
          } else {
            // No more registrants, clear out the unused badges on the final page
            cell.clear();
          }
        }
      }
    }
  }

  // Save and close the document
  doc.saveAndClose();
  return newFile.getUrl();
}

// --- TESTING THE MERGE ---
function testMailMerge() {
  // Use the same Event ID you used in the previous test
  const testEventId = 'YOUR_EVENT_ID_HERE';
  generateNametagsDocument(testEventId);
}

// Same as testMailMerge, but with the "moved from" beta overlay turned on
function testMailMergeWithMovedFrom() {
  const testEventId = 'YOUR_EVENT_ID_HERE';
  generateNametagsDocument(testEventId, true);
}
