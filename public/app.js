/**
 * app.js: the behavior of the dashboard page (runs in the browser).
 *
 * The browser only ever talks to OUR server (/api/...), never to Wix directly,
 * so the Wix API key is never visible here.
 *
 * Main parts:
 *   1. api()          - one helper for every request to our server
 *   2. List & paging  - load a page of contacts and draw the table
 *   3. Add / Edit     - the contact form dialog
 *   4. Delete         - the confirmation dialog
 *   5. Notices        - success / error messages
 *
 * Safety note: contact data is always inserted with textContent (never
 * innerHTML), so a name like "<script>" is shown as text, not run as code.
 */
(function () {
  'use strict';

  var PAGE_SIZE = 25;
  var Validation = window.ContactValidation; // from /validation.js
  var FIELDS = Validation.FIELDS; // firstName, lastName, email, phone, company

  function $(id) {
    return document.getElementById(id);
  }

  var el = {
    addBtn: $('add-btn'),
    refreshBtn: $('refresh-btn'),
    notice: $('notice'),
    noticeText: $('notice-text'),
    noticeClose: $('notice-close'),
    card: document.querySelector('.card'),
    listLoading: $('list-loading'),
    listError: $('list-error'),
    listErrorText: $('list-error-text'),
    retryBtn: $('retry-btn'),
    firstPageBtn: $('first-page-btn'),
    listEmpty: $('list-empty'),
    emptyAddBtn: $('empty-add-btn'),
    table: $('contacts-table'),
    tbody: $('contacts-body'),
    pager: $('pager'),
    prevBtn: $('prev-btn'),
    nextBtn: $('next-btn'),
    pageInfo: $('page-info'),
    // contact form
    contactDialog: $('contact-dialog'),
    contactForm: $('contact-form'),
    contactTitle: $('contact-dialog-title'),
    formFields: $('form-fields'),
    formError: $('form-error'),
    reloadLatestBtn: $('reload-latest-btn'),
    cancelBtn: $('cancel-btn'),
    saveBtn: $('save-btn'),
    // delete dialog
    deleteDialog: $('delete-dialog'),
    deleteName: $('delete-name'),
    deleteMemberNote: $('delete-member-note'),
    deleteError: $('delete-error'),
    deleteCancelBtn: $('delete-cancel-btn'),
    deleteConfirmBtn: $('delete-confirm-btn'),
  };

  var state = {
    // Paging: Wix gives a "cursor" (bookmark) for the next page. We remember
    // the cursors of the pages we've seen so "Previous" can go back.
    currentCursor: null, // cursor of the page on screen (null = first page)
    cursorStack: [], // cursors of the pages before it
    nextCursor: null,
    pageNumber: 1,
    lastListRequest: null, // to retry after an error
    listRequestId: 0, // to ignore answers from outdated list requests
    listLoading: false,
    hasRows: false,
    // Form / delete
    busy: false, // true while a save or delete request is running
    editing: null, // { id, revision } when editing; null when adding
    deleting: null, // the contact shown in the delete dialog
    listNeedsReload: false,
  };

  // =====================================================================
  // 1. api(): send a request to our server and return the JSON answer.
  //    On failure it throws an Error with .code, .status and .fieldErrors.
  // =====================================================================
  async function api(method, path, body) {
    var options = { method: method, headers: {} };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    var response;
    try {
      response = await fetch(path, options);
    } catch (networkError) {
      var err = new Error('Could not reach the dashboard server. Make sure it is running (npm start) and try again.');
      err.code = 'NETWORK_ERROR';
      throw err;
    }

    var data = null;
    try {
      data = await response.json();
    } catch (parseError) {
      data = null;
    }

    if (!response.ok) {
      var info = (data && data.error) || {};
      var apiError = new Error(info.message || 'Request failed (HTTP ' + response.status + ').');
      apiError.code = info.code || 'HTTP_' + response.status;
      apiError.status = response.status;
      apiError.fieldErrors = info.fieldErrors || null;
      throw apiError;
    }
    return data;
  }

  // =====================================================================
  // 2. List & paging
  // =====================================================================

  /**
   * Loads one page of contacts.
   *   cursor:     which page (null = first page)
   *   pageNumber: shown as "Page N"
   *   stack:      the cursors of earlier pages, saved only if loading succeeds
   */
  async function loadPage(cursor, pageNumber, stack) {
    var requestId = ++state.listRequestId;
    state.lastListRequest = { cursor: cursor, pageNumber: pageNumber, stack: stack };
    setListLoading(true);

    try {
      var params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (cursor) params.set('cursor', cursor);
      var data = await api('GET', '/api/contacts?' + params.toString());
      if (requestId !== state.listRequestId) return; // a newer request replaced this one

      // A later page can become empty, e.g. after deleting its last contact: go back one page.
      if (data.contacts.length === 0 && pageNumber > 1) {
        var previousStack = stack.slice();
        var previousCursor = previousStack.pop() || null;
        return await loadPage(previousCursor, pageNumber - 1, previousStack);
      }

      state.currentCursor = cursor;
      state.cursorStack = stack;
      state.pageNumber = pageNumber;
      state.nextCursor = data.paging.hasNext ? data.paging.nextCursor : null;
      renderList(data.contacts, data.paging);
    } catch (err) {
      if (requestId !== state.listRequestId) return;
      showListError(err.message, pageNumber > 1);
    } finally {
      if (requestId === state.listRequestId) setListLoading(false);
    }
  }

  function loadFirstPage() {
    return loadPage(null, 1, []);
  }

  function reloadCurrentPage() {
    return loadPage(state.currentCursor, state.pageNumber, state.cursorStack.slice());
  }

  function goToNextPage() {
    if (!state.nextCursor || state.listLoading) return;
    loadPage(state.nextCursor, state.pageNumber + 1, state.cursorStack.concat([state.currentCursor]));
  }

  function goToPreviousPage() {
    if (state.pageNumber <= 1 || state.listLoading) return;
    var stack = state.cursorStack.slice();
    var cursor = stack.pop() || null;
    loadPage(cursor, state.pageNumber - 1, stack);
  }

  function setListLoading(isLoading) {
    state.listLoading = isLoading;
    el.listLoading.hidden = !isLoading;
    // If a table is already on screen, keep it and show a slim loading bar.
    el.card.classList.toggle('is-refreshing', isLoading && state.hasRows);
    if (isLoading) {
      el.listError.hidden = true;
      el.listEmpty.hidden = true;
      if (!state.hasRows) {
        el.table.hidden = true;
        el.pager.hidden = true;
      }
    }
    el.refreshBtn.disabled = isLoading;
    updatePagerButtons();
  }

  function updatePagerButtons() {
    el.prevBtn.disabled = state.listLoading || state.pageNumber <= 1;
    el.nextBtn.disabled = state.listLoading || !state.nextCursor;
  }

  function showListError(message, canGoToFirstPage) {
    state.hasRows = false;
    el.table.hidden = true;
    el.pager.hidden = true;
    el.listEmpty.hidden = true;
    el.listErrorText.textContent = message;
    el.firstPageBtn.hidden = !canGoToFirstPage;
    el.listError.hidden = false;
  }

  function renderList(contacts, paging) {
    el.listError.hidden = true;
    el.tbody.replaceChildren();

    if (contacts.length === 0) {
      state.hasRows = false;
      el.table.hidden = true;
      el.pager.hidden = true;
      el.listEmpty.hidden = false;
      return;
    }

    contacts.forEach(function (contact) {
      el.tbody.appendChild(buildRow(contact));
    });
    state.hasRows = true;
    el.listEmpty.hidden = true;
    el.table.hidden = false;

    // Pager: only needed when there is more than one page.
    var hasMultiplePages = state.pageNumber > 1 || paging.hasNext;
    el.pager.hidden = !hasMultiplePages;
    var info = 'Page ' + state.pageNumber;
    if (typeof paging.total === 'number') {
      info += ' · ' + paging.total + (paging.total === 1 ? ' contact' : ' contacts') + ' in total';
    }
    el.pageInfo.textContent = info;
    updatePagerButtons();
  }

  function displayName(contact) {
    var name = (contact.firstName + ' ' + contact.lastName).trim();
    return name || contact.email || contact.phone || 'this contact';
  }

  function formatDate(isoDate) {
    if (!isoDate) return '';
    var date = new Date(isoDate);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function textCell(label, text, className) {
    var td = document.createElement('td');
    td.setAttribute('data-label', label);
    if (className) td.className = className;
    if (text) {
      td.textContent = text;
    } else {
      var dash = document.createElement('span');
      dash.className = 'empty-value';
      dash.textContent = '—';
      td.appendChild(dash);
    }
    return td;
  }

  function buildRow(contact) {
    var tr = document.createElement('tr');
    tr.setAttribute('data-testid', 'contact-row');
    tr.setAttribute('data-contact-id', contact.id);

    var fullName = (contact.firstName + ' ' + contact.lastName).trim();
    var nameCell = textCell('Name', fullName, 'cell-name');
    if (contact.isMember) {
      var badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'Member';
      badge.title = 'This contact is a site member';
      nameCell.appendChild(badge);
    }
    tr.appendChild(nameCell);
    tr.appendChild(textCell('Email', contact.email));
    tr.appendChild(textCell('Phone', contact.phone));
    tr.appendChild(textCell('Company', contact.company));
    tr.appendChild(textCell('Added', formatDate(contact.createdDate)));

    var actions = document.createElement('td');
    actions.className = 'cell-actions';

    var editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-link';
    editBtn.textContent = 'Edit';
    editBtn.setAttribute('aria-label', 'Edit ' + displayName(contact));
    editBtn.setAttribute('data-testid', 'edit-button');
    editBtn.addEventListener('click', function () {
      openEditForm(contact.id, editBtn);
    });

    var deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn-link danger';
    deleteBtn.textContent = 'Delete';
    deleteBtn.setAttribute('aria-label', 'Delete ' + displayName(contact));
    deleteBtn.setAttribute('data-testid', 'delete-button');
    deleteBtn.addEventListener('click', function () {
      openDeleteDialog(contact);
    });

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);
    tr.appendChild(actions);
    return tr;
  }

  // =====================================================================
  // 3. Add / Edit form
  // =====================================================================

  function openAddForm() {
    state.editing = null;
    resetForm();
    el.contactTitle.textContent = 'Add contact';
    el.saveBtn.textContent = 'Create contact';
    el.contactDialog.showModal();
    $('firstName').focus();
  }

  /** Always fetch the latest copy from Wix before editing (fresh revision). */
  async function openEditForm(contactId, triggerBtn) {
    if (triggerBtn.disabled) return; // already opening
    var originalText = triggerBtn.textContent;
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Opening…';
    try {
      var data = await api('GET', '/api/contacts/' + encodeURIComponent(contactId));
      resetForm();
      fillForm(data.contact);
      state.editing = { id: data.contact.id, revision: data.contact.revision };
      el.contactTitle.textContent = 'Edit contact';
      el.saveBtn.textContent = 'Save changes';
      el.contactDialog.showModal();
      $('firstName').focus();
    } catch (err) {
      showNotice(err.message, 'error');
      if (err.code === 'NOT_FOUND') reloadCurrentPage();
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = originalText;
    }
  }

  function resetForm() {
    el.contactForm.reset();
    clearFormErrors();
    el.reloadLatestBtn.hidden = true;
  }

  function fillForm(contact) {
    FIELDS.forEach(function (field) {
      $(field).value = contact[field] || '';
    });
  }

  function readForm() {
    var values = {};
    FIELDS.forEach(function (field) {
      values[field] = $(field).value;
    });
    return values;
  }

  function clearFormErrors() {
    el.formError.hidden = true;
    el.formError.textContent = '';
    FIELDS.forEach(function (field) {
      $(field).removeAttribute('aria-invalid');
      $(field + '-error').textContent = '';
    });
  }

  /** Shows errors next to fields; anything not about one field goes on top. */
  function showFormErrors(errors) {
    var general = [];
    var firstInvalid = null;
    Object.keys(errors).forEach(function (key) {
      if (FIELDS.indexOf(key) !== -1) {
        $(key).setAttribute('aria-invalid', 'true');
        $(key + '-error').textContent = errors[key];
        if (!firstInvalid) firstInvalid = $(key);
      } else {
        general.push(errors[key]);
      }
    });
    if (general.length > 0) showFormError(general.join(' '));
    if (firstInvalid) firstInvalid.focus();
  }

  function showFormError(message) {
    el.formError.textContent = message;
    el.formError.hidden = false;
  }

  /** Locks the form while saving, so it can't be submitted twice. */
  function setFormBusy(isBusy) {
    state.busy = isBusy;
    el.formFields.disabled = isBusy;
    el.saveBtn.disabled = isBusy;
    el.cancelBtn.disabled = isBusy;
    el.reloadLatestBtn.disabled = isBusy;
    if (isBusy) {
      el.saveBtn.dataset.label = el.saveBtn.textContent;
      el.saveBtn.textContent = 'Saving…';
    } else if (el.saveBtn.dataset.label) {
      el.saveBtn.textContent = el.saveBtn.dataset.label;
    }
  }

  async function onFormSubmit(event) {
    event.preventDefault();
    if (state.busy) return; // a save is already running

    clearFormErrors();
    el.reloadLatestBtn.hidden = true;
    var values = readForm();

    // Check in the browser first for instant feedback (the server checks again).
    var check = Validation.validateContactInput(values);
    if (Validation.hasErrors(check.errors)) {
      showFormErrors(check.errors);
      return;
    }

    setFormBusy(true);
    try {
      if (state.editing) {
        var body = Object.assign({}, values, { revision: state.editing.revision });
        var updated = await api('PATCH', '/api/contacts/' + encodeURIComponent(state.editing.id), body);
        closeContactDialog();
        showNotice(updated.unchanged ? 'No changes to save.' : 'Contact updated.', updated.unchanged ? 'info' : 'success');
        reloadCurrentPage();
      } else {
        await api('POST', '/api/contacts', values);
        closeContactDialog();
        showNotice('Contact created.', 'success');
        loadFirstPage(); // newest contacts are shown first
      }
    } catch (err) {
      if (err.fieldErrors) {
        showFormErrors(err.fieldErrors);
      } else {
        showFormError(err.message);
      }
      if (err.code === 'REVISION_CONFLICT') {
        el.reloadLatestBtn.hidden = false;
      }
      if (err.code === 'NOT_FOUND') {
        state.listNeedsReload = true;
      }
    } finally {
      setFormBusy(false);
    }
  }

  /** After a revision conflict: load the newest version into the form. */
  async function reloadLatestVersion() {
    if (!state.editing || state.busy) return;
    setFormBusy(true);
    try {
      var data = await api('GET', '/api/contacts/' + encodeURIComponent(state.editing.id));
      clearFormErrors();
      fillForm(data.contact);
      state.editing.revision = data.contact.revision;
      el.reloadLatestBtn.hidden = true;
      showFormError('Loaded the latest version from Wix. Your unsaved changes were replaced; please make them again and save.');
      state.listNeedsReload = true;
    } catch (err) {
      showFormError(err.message);
    } finally {
      setFormBusy(false);
    }
  }

  function closeContactDialog() {
    if (el.contactDialog.open) el.contactDialog.close();
  }

  // =====================================================================
  // 4. Delete
  // =====================================================================

  function openDeleteDialog(contact) {
    state.deleting = contact;
    el.deleteName.textContent = displayName(contact);
    el.deleteMemberNote.hidden = !contact.isMember;
    el.deleteError.hidden = true;
    el.deleteError.textContent = '';
    el.deleteDialog.showModal();
    el.deleteCancelBtn.focus(); // safer default: Cancel, not Delete
  }

  function setDeleteBusy(isBusy) {
    state.busy = isBusy;
    el.deleteConfirmBtn.disabled = isBusy;
    el.deleteCancelBtn.disabled = isBusy;
    el.deleteConfirmBtn.textContent = isBusy ? 'Deleting…' : 'Delete';
  }

  async function confirmDelete() {
    if (state.busy || !state.deleting) return; // already deleting
    setDeleteBusy(true);
    try {
      await api('DELETE', '/api/contacts/' + encodeURIComponent(state.deleting.id));
      el.deleteDialog.close();
      showNotice('Contact deleted. It is in the Wix trash bin for 90 days.', 'success');
      reloadCurrentPage();
    } catch (err) {
      el.deleteError.textContent = err.message;
      el.deleteError.hidden = false;
      if (err.code === 'NOT_FOUND') state.listNeedsReload = true;
    } finally {
      setDeleteBusy(false);
    }
  }

  // =====================================================================
  // 5. Notices
  // =====================================================================
  var noticeTimer = null;

  function showNotice(message, type) {
    clearTimeout(noticeTimer);
    el.noticeText.textContent = message;
    el.notice.className = 'notice notice-' + (type || 'info');
    el.notice.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.notice.hidden = false;
    // Success and info messages disappear by themselves; errors stay until closed.
    if (type !== 'error') {
      noticeTimer = setTimeout(hideNotice, 5000);
    }
  }

  function hideNotice() {
    el.notice.hidden = true;
  }

  // =====================================================================
  // Wire up the buttons and load the first page
  // =====================================================================

  // Dialogs can't be closed (Esc key) while a request is running.
  [el.contactDialog, el.deleteDialog].forEach(function (dialog) {
    dialog.addEventListener('cancel', function (event) {
      if (state.busy) event.preventDefault();
    });
    dialog.addEventListener('close', function () {
      if (state.listNeedsReload) {
        state.listNeedsReload = false;
        reloadCurrentPage();
      }
    });
  });

  el.addBtn.addEventListener('click', openAddForm);
  el.emptyAddBtn.addEventListener('click', openAddForm);
  el.refreshBtn.addEventListener('click', reloadCurrentPage);
  el.retryBtn.addEventListener('click', function () {
    var last = state.lastListRequest || { cursor: null, pageNumber: 1, stack: [] };
    loadPage(last.cursor, last.pageNumber, last.stack);
  });
  el.firstPageBtn.addEventListener('click', loadFirstPage);
  el.prevBtn.addEventListener('click', goToPreviousPage);
  el.nextBtn.addEventListener('click', goToNextPage);
  el.noticeClose.addEventListener('click', hideNotice);

  el.contactForm.addEventListener('submit', onFormSubmit);
  el.cancelBtn.addEventListener('click', function () {
    if (!state.busy) closeContactDialog();
  });
  el.reloadLatestBtn.addEventListener('click', reloadLatestVersion);

  el.deleteConfirmBtn.addEventListener('click', confirmDelete);
  el.deleteCancelBtn.addEventListener('click', function () {
    if (!state.busy) el.deleteDialog.close();
  });

  loadFirstPage();
})();
