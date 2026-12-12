/** @import { Page } from '@playwright/test'; */

/**
 * Sets up the Autocomplete test page.
 * @param {object} fixtures The test fixtures.
 * @param {Page} fixtures.page The Playwright page.
 * @returns {Promise<void>} The promise.
 */
export async function setupAutocomplete({ page }) {
    await page.evaluate((markup) => {
        $.setHtml(document.body, markup);
    }, '<input id="autocomplete"><input id="autocomplete2"><button id="outside">Outside</button>');
}
