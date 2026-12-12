import { expect, test } from '#test';
import { setupAutocomplete } from '../setup/autocomplete.js';

test.describe('Autocomplete', () => {
    test.beforeEach(setupAutocomplete);

    test.describe('native input state', () => {
        test('honors disabled fieldsets and their first legend exemption', async ({ page }) => {
            await page.evaluate(() => {
                $.setHtml(document.body,
                    '<fieldset disabled><legend><input id="legend"></legend>' +
                    '<fieldset><input id="autocomplete"></fieldset></fieldset>',
                );
                for (const id of ['legend', 'autocomplete']) {
                    UI.Autocomplete.init($.findOne(`#${id}`), { data: ['One'], minSearch: 0 }).show();
                }
            });

            await expect(page.locator('#legend')).toHaveAttribute('aria-expanded', 'true');
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
            await expect(page.locator('.autocomplete-menu')).toHaveCount(1);
        });

        for (const { target, property } of [
            { target: '#autocomplete', property: 'readOnly' },
            { target: '#autocomplete', property: 'disabled' },
            { target: '#inner', property: 'disabled' },
            { target: '#outer', property: 'disabled' },
        ]) {
            test(`closes the menu when ${target}.${property} changes and reopens when enabled`, async ({ page }) => {
                await page.evaluate(() => {
                    $.setHtml(document.body, '<fieldset id="outer"><fieldset id="inner"><input id="autocomplete"></fieldset></fieldset>');
                    UI.Autocomplete.init($.findOne('#autocomplete'), { data: ['One'], minSearch: 0 }).show();
                });
                await expect(page.locator('.autocomplete-menu')).toBeVisible();
                await page.evaluate(({ target, property }) => $.setProperty(target, property, true), { target, property });
                await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
                await expect(page.locator('#autocomplete')).not.toHaveAttribute('aria-activedescendant');
                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);

                await page.evaluate(({ target, property }) => {
                    $.setProperty(target, property, false);
                    $('#autocomplete').autocomplete('show');
                }, { target, property });
                await expect(page.locator('.autocomplete-item')).toHaveText('One');
            });

            for (const method of ['click', 'Enter']) {
                test(`prevents ${method} selection immediately after ${target}.${property} changes`, async ({ page }) => {
                    await page.evaluate(({ target, property, method }) => {
                        $.setHtml(document.body, '<fieldset id="outer"><fieldset id="inner"><input id="autocomplete"></fieldset></fieldset>');
                        const input = $.findOne('#autocomplete');
                        UI.Autocomplete.init(input, { data: ['One'], minSearch: 0 }).show();
                        $.addEvent(input, 'change', () => $.setDataset(input, 'changed', true));
                        $.setProperty(target, property, true);

                        // Dispatch in the same turn, before mutation observers run.
                        if (method === 'click') {
                            $.click('.autocomplete-item');
                        } else {
                            input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
                        }
                    }, { target, property, method });

                    await expect(page.locator('#autocomplete')).toHaveValue('');
                    await expect(page.locator('#autocomplete')).not.toHaveAttribute('data-changed');
                });
            }
        }

        test('stops showing when a show listener changes native state', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                $.addEvent(input, 'show.ui.autocomplete', () => $.setProperty(input, 'readOnly', true));
                UI.Autocomplete.init(input, { data: ['One'], minSearch: 0 }).show();
            });
            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
        });

        test('ignores pending native state mutations after disposal and permits reinitialization', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                const instance = UI.Autocomplete.init(input, { data: ['One'], minSearch: 0 });
                instance.show();
                $.setProperty(input, 'readOnly', true);
                instance.dispose();
                $.setProperty(input, 'readOnly', false);
                UI.Autocomplete.init(input, { data: ['Two'], minSearch: 0 }).show();
            });
            await expect(page.locator('.autocomplete-item')).toHaveText('Two');
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'true');
        });
    });

    test.describe('input attributes and accessibility', () => {
        test('renders combobox and listbox attributes', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One'],
                    minSearch: 0,
                }).show();
            });

            const input = page.locator('#autocomplete');
            const menu = page.locator('.autocomplete-menu');
            await expect(input).toHaveAttribute('role', 'combobox');
            await expect(input).toHaveAttribute('aria-autocomplete', 'list');
            await expect(input).toHaveAttribute('aria-haspopup', 'listbox');
            await expect(input).toHaveAttribute('aria-expanded', 'true');
            await expect(input).toHaveAttribute('aria-controls', await menu.getAttribute('id'));
            await expect(menu).toHaveAttribute('role', 'listbox');
            await expect(menu).toHaveAttribute('aria-busy', 'false');
            await expect(menu.locator('[role="option"]')).toHaveCount(1);
        });

        test('maintains a valid active descendant while navigating', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One', 'Two'],
                    minSearch: 0,
                }).show();
            });

            const input = page.locator('#autocomplete');
            const items = page.locator('.autocomplete-item');
            await expect(input).toHaveAttribute('aria-activedescendant', await items.first().getAttribute('id'));
            await input.press('ArrowDown');
            await expect(input).toHaveAttribute('aria-activedescendant', await items.nth(1).getAttribute('id'));
            await input.press('Escape');
            await expect(input).not.toHaveAttribute('aria-activedescendant');
        });

        test('generates unique menu and option IDs for multiple inputs', async ({ page }) => {
            expect(await page.evaluate(() => {
                for (const selector of ['#autocomplete', '#autocomplete2']) {
                    UI.Autocomplete.init($.findOne(selector), {
                        data: ['One'],
                        minSearch: 0,
                    }).show();
                }
                const ids = $.find('[id]').map((node) => $.getProperty(node, 'id'));
                return new Set(ids).size === ids.length;
            })).toBe(true);

            await expect(page.locator('.autocomplete-menu')).toHaveCount(2);
        });
    });

    test.describe('events', () => {
        test('triggers lifecycle events in order', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                window.events = [];
                for (const eventName of ['show', 'shown', 'hide', 'hidden']) {
                    $.addEvent(input, `${eventName}.ui.autocomplete`, (event) => {
                        window.events.push(`${event.type}.${event.namespace}`);
                    });
                }
                window.autocomplete = UI.Autocomplete.init(input, {
                    data: ['One'],
                    minSearch: 0,
                });
                window.autocomplete.show();
            });
            await expect.poll(() => page.evaluate(() => window.events.includes('shown.ui.autocomplete'))).toBe(true);
            await page.evaluate(() => window.autocomplete.hide());
            await expect.poll(() => page.evaluate(() => window.events.includes('hidden.ui.autocomplete'))).toBe(true);

            expect(await page.evaluate(() => window.events)).toEqual([
                'show.ui.autocomplete',
                'shown.ui.autocomplete',
                'hide.ui.autocomplete',
                'hidden.ui.autocomplete',
            ]);
        });

        test('suppresses stale transition completion events', async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'no-preference' });
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                window.events = [];
                $.addEvent(input, 'shown.ui.autocomplete hidden.ui.autocomplete', (event) => {
                    window.events.push(event.type);
                });
                window.autocomplete = UI.Autocomplete.init(input, {
                    data: ['One'],
                    duration: 80,
                    minSearch: 0,
                });
                window.autocomplete.show();
                window.autocomplete.hide();
                window.autocomplete.show();
            });
            await page.evaluate(async () => {
                await Promise.allSettled($.findOne('.autocomplete-menu').getAnimations()
                    .map((animation) => animation.finished));
            });

            await expect.poll(() => page.evaluate(() => window.events)).toEqual(['shown']);
            await expect(page.locator('.autocomplete-menu')).toBeVisible();
        });

        test('triggers one change event when a different result is selected', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                window.changes = [];
                $.addEvent(input, 'change.ui.autocomplete', (event) => {
                    window.changes.push({
                        namespace: event.namespace,
                        type: event.type,
                        value: $.getValue(event.currentTarget),
                    });
                });
                UI.Autocomplete.init(input, {
                    data: ['One'],
                    minSearch: 0,
                }).show();
            });
            await page.locator('.autocomplete-item').click();

            expect(await page.evaluate(() => window.changes)).toEqual([
                {
                    namespace: 'ui.autocomplete',
                    type: 'change',
                    value: 'One',
                },
            ]);
            await expect(page.locator('#autocomplete')).toHaveValue('One');
        });

        test('does not trigger change when selecting the current value', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                $.setValue(input, 'One');
                window.changes = 0;
                $.addEvent(input, 'change.ui.autocomplete', () => window.changes++);
                UI.Autocomplete.init(input, {
                    data: ['One'],
                    minSearch: 0,
                }).show();
            });
            await page.locator('.autocomplete-item').click();

            expect(await page.evaluate(() => window.changes)).toBe(0);
        });
    });

    test.describe('user events', () => {
        test.beforeEach(async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One', 'Two', 'Three'],
                    minSearch: 0,
                });
            });
        });

        test.describe('mouse', () => {
            test('opens on input and selects with the mouse', async ({ page }) => {
                const input = page.locator('#autocomplete');
                await input.fill('o');
                const item = page.locator('.autocomplete-item').filter({ hasText: 'One' });
                await expect(item).toBeVisible();
                await item.click();

                await expect(input).toHaveValue('One');
                await expect(input).toBeFocused();
                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            });

            test('updates focus on mouseover', async ({ page }) => {
                const input = page.locator('#autocomplete');
                await input.focus();
                await page.evaluate(() => $.getData('#autocomplete', 'autocomplete').show());
                const item = page.locator('.autocomplete-item').nth(1);
                await item.hover();

                await expect(item).toHaveClass(/focus/);
                await expect(input).toHaveAttribute('aria-activedescendant', await item.getAttribute('id'));
            });

            test('ignores non-primary result clicks', async ({ page }) => {
                const input = page.locator('#autocomplete');
                await input.focus();
                await input.press('ArrowDown');
                await page.locator('.autocomplete-item').first().dispatchEvent('click', { button: 2 });

                await expect(input).toHaveValue('');
                await expect(page.locator('.autocomplete-menu')).toBeVisible();
            });

            test('does not suppress the context menu', async ({ page }) => {
                const allowed = await page.evaluate(() => {
                    const input = $.findOne('#autocomplete');
                    $.focus(input);
                    $.getData(input, 'autocomplete').show();
                    return $.findOne('.autocomplete-item').dispatchEvent(
                        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
                    );
                });

                expect(allowed).toBe(true);
            });
        });

        test.describe('keyboard', () => {
            test('navigates with arrow keys and keeps boundary focus', async ({ page }) => {
                const input = page.locator('#autocomplete');
                await input.focus();
                await input.press('ArrowDown');
                const items = page.locator('.autocomplete-item');
                await expect(items.first()).toHaveClass(/focus/);
                await input.press('ArrowDown');
                await expect(items.nth(1)).toHaveClass(/focus/);
                await input.press('ArrowUp');
                await expect(items.first()).toHaveClass(/focus/);
                await input.press('ArrowUp');
                await expect(items.first()).toHaveClass(/focus/);
            });

            test('opens at the last result with ArrowUp', async ({ page }) => {
                const input = page.locator('#autocomplete');
                await input.focus();
                await input.press('ArrowUp');

                await expect(page.locator('.autocomplete-item').last()).toHaveClass(/focus/);
            });

            test('selects with Enter without submitting the form', async ({ page }) => {
                await page.evaluate(() => {
                    $.setHtml(
                        document.body,
                        '<form id="form"><input id="autocomplete"><button>Submit</button></form>',
                    );
                    window.submits = 0;
                    $.addEvent('#form', 'submit', (event) => {
                        event.preventDefault();
                        window.submits++;
                    });
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        data: ['One'],
                        minSearch: 0,
                    });
                });
                const input = page.locator('#autocomplete');
                await input.focus();
                await input.press('ArrowDown');
                await input.press('Enter');

                await expect(input).toHaveValue('One');
                expect(await page.evaluate(() => window.submits)).toBe(0);
            });

            test('closes with Escape without propagating to a parent handler', async ({ page }) => {
                await page.evaluate(() => {
                    window.escapes = 0;
                    $.addEvent(document.body, 'keydown', (event) => {
                        if (event.key === 'Escape') {
                            window.escapes++;
                        }
                    });
                });
                const input = page.locator('#autocomplete');
                await input.focus();
                await input.press('ArrowDown');
                await input.press('Escape');

                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
                expect(await page.evaluate(() => window.escapes)).toBe(0);
            });

            test('ignores unrelated keys without changing the open menu', async ({ page }) => {
                const input = page.locator('#autocomplete');
                await input.focus();
                await input.press('ArrowDown');
                await input.press('Shift');

                await expect(page.locator('.autocomplete-menu')).toBeVisible();
                await expect(page.locator('.autocomplete-item').first()).toHaveClass(/focus/);
            });
        });

        test.describe('focus and input', () => {
            test('closes on blur', async ({ page }) => {
                const input = page.locator('#autocomplete');
                await input.focus();
                await input.press('ArrowDown');
                await page.locator('#outside').focus();

                await expect(page.locator('#outside')).toBeFocused();
                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            });

            test.describe('queued input', () => {
                test.use({ mockClock: true });

                test('ignores queued input work after focus moves away', async ({ page }) => {
                    await page.evaluate(() => {
                        const input = $.findOne('#autocomplete');
                        $.focus(input);
                        $.setValue(input, 'o');
                        $.triggerEvent(input, 'input', { cancelable: false });
                        $.focus('#outside');
                    });
                    await page.clock.runFor(1);

                    await expect(page.locator('#outside')).toBeFocused();
                    await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
                });
            });
        });
    });
});
