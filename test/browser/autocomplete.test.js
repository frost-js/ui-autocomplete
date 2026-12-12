import { expect, test } from '#test';
import { setupAutocomplete } from '../setup/autocomplete.js';

test.describe('Autocomplete', () => {
    test.beforeEach(setupAutocomplete);

    test.describe('#init', () => {
        for (const { name, init } of [
            { name: 'class', init: () => UI.Autocomplete.init($.findOne('#autocomplete')) },
            { name: 'QuerySet', init: () => $('#autocomplete').autocomplete() },
        ]) {
            test(`creates and registers an Autocomplete (${name})`, async ({ page }) => {
                const instance = await page.evaluateHandle(init);
                expect(await instance.evaluate((value) => value instanceof UI.Autocomplete)).toBe(true);
                expect(await instance.evaluate((value) => $.getData('#autocomplete', 'autocomplete') === value)).toBe(true);
            });
        }

        test('rejects non-element arguments without disturbing an existing instance', async ({ page }) => {
            const state = await page.evaluate(() => {
                const node = $.findOne('#autocomplete');
                const instance = UI.Autocomplete.init(node);
                const html = $.getHtml(document.body);
                const errors = [];

                for (const [name, argument] of [
                    ['null', null],
                    ['undefined', undefined],
                    ['selector', '#autocomplete'],
                    ['malformed selector', '['],
                    ['array', [node]],
                    ['QuerySet', $('#autocomplete')],
                    ['document', document],
                    ['text node', document.createTextNode('text')],
                ]) {
                    for (const [method, init] of [
                        ['constructor', (node) => new UI.Autocomplete(node)],
                        ['init', (node) => UI.Autocomplete.init(node)],
                    ]) {
                        let message = null;

                        try {
                            init(argument);
                        } catch (error) {
                            message = `${error.name}: ${error.message}`;
                        }

                        errors.push({ name, method, message });
                    }
                }

                return {
                    errors,
                    unchanged: $.getHtml(document.body) === html &&
                        $.getData(node, UI.Autocomplete.DATA_KEY) === instance,
                };
            });

            for (const { name, method, message } of state.errors) {
                expect(message, `${name} (${method})`).toBe('TypeError: Autocomplete must be created on an input element.');
            }
            expect(state.unchanged).toBe(true);
        });

        for (const tag of ['div', 'select', 'textarea']) {
            for (const { name, init } of [
                { name: 'constructor', init: () => new UI.Autocomplete($.findOne('#invalid')) },
                { name: 'class', init: () => UI.Autocomplete.init($.findOne('#invalid')) },
                { name: 'QuerySet', init: () => $('#invalid').autocomplete() },
            ]) {
                test(`rejects ${tag} elements without side effects (${name})`, async ({ page }) => {
                    const markup = await page.evaluate((tag) => {
                        $.setHtml(document.body, `<${tag} id="invalid" class="existing" tabindex="7"></${tag}>`);
                        return $.getHtml(document.body);
                    }, tag);

                    await expect(page.evaluate(init)).rejects.toThrow(
                        'Autocomplete must be created on an input element.',
                    );

                    expect(await page.evaluate(() => $.hasData('#invalid', 'autocomplete'))).toBe(false);
                    expect(await page.evaluate(() => $.getHtml(document.body))).toBe(markup);
                });
            }
        }

        test('creates multiple Autocompletes and returns the first (QuerySet)', async ({ page }) => {
            expect(await page.evaluate(() => {
                const first = $('input').autocomplete();
                return {
                    returnedFirst: first === $.getData('#autocomplete', 'autocomplete'),
                    initialized: ['#autocomplete', '#autocomplete2'].map((selector) => $.getData(selector, 'autocomplete') instanceof UI.Autocomplete),
                };
            })).toEqual({ returnedFirst: true, initialized: [true, true] });
        });

        test('reuses an existing Autocomplete', async ({ page }) => {
            expect(await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                const first = UI.Autocomplete.init(input, { data: ['First'] });
                const second = UI.Autocomplete.init(input, { data: ['Second'] });
                return first === second;
            })).toBe(true);
        });

        test('exposes frozen normalized options', async ({ page }) => {
            expect(await page.evaluate(() => {
                const autocomplete = UI.Autocomplete.init(
                    $.findOne('#autocomplete'),
                    { data: ['One'], minSearch: 0 },
                );
                return {
                    data: autocomplete.options.data,
                    frozen: Object.isFrozen(autocomplete.options),
                    minSearch: autocomplete.options.minSearch,
                    placement: autocomplete.options.placement,
                    position: autocomplete.options.position,
                };
            })).toEqual({
                data: ['One'],
                frozen: true,
                minSearch: 0,
                placement: 'bottom',
                position: 'start',
            });
        });

        test.describe('failed initialization', () => {
            test.beforeEach(async ({ page }) => {
                await page.evaluate(() => {
                    $.setHtml(document.body,
                        '<form id="lifecycle-form"><label for="lifecycle-input">Label</label>' +
                        '<input id="lifecycle-input" tabindex="7" aria-hidden="false" aria-describedby="hint" type="text"></form>',
                    );
                    window.resetCalls = 0;
                    $.addEvent('#lifecycle-form', 'reset.ui.autocomplete', () => window.resetCalls++);
                });
            });

            test('rolls back an invalid remote language options', async ({ page }) => {
                await expect(page.evaluate(() =>
                    UI.Autocomplete.init($.findOne('#lifecycle-input'), { getResults: () => [], lang: null }),
                )).rejects.toThrow();

                expect(await page.evaluate(() => $.hasData('#lifecycle-input', 'autocomplete'))).toBe(false);
                await expect(page.locator('#lifecycle-input')).not.toHaveClass(/\bvisually-hidden\b/);
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('tabindex', '7');
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('aria-hidden', 'false');
                await expect(page.locator('#lifecycle-input')).toHaveAttribute('aria-describedby', 'hint');
                await expect(page.locator('#lifecycle-form > label')).not.toHaveAttribute('id');
                await expect(page.locator('#lifecycle-form > *')).toHaveCount(2);

                await page.evaluate(() => $.triggerEvent('#lifecycle-form', 'reset.ui.autocomplete'));
                expect(await page.evaluate(() => window.resetCalls)).toBe(1);

                expect(await page.evaluate(() => {
                    const node = $.findOne('#lifecycle-input');
                    const instance = UI.Autocomplete.init(node);
                    return $.getData(node, 'autocomplete') === instance;
                })).toBe(true);
            });
        });
    });

    test.describe('#dispose', () => {
        for (const { name, dispose } of [
            { name: 'class', dispose: () => window.disposedAutocomplete.dispose() },
            { name: 'QuerySet', dispose: () => $('#autocomplete').autocomplete('dispose') },
        ]) {
            test(`removes the menu and restores pre-existing input attributes (${name})`, async ({ page }) => {
                await page.evaluate(() => {
                    $.setHtml(
                        document.body,
                        `
                            <input
                                id="autocomplete"
                                role="searchbox"
                                aria-controls="old-controls"
                                aria-autocomplete="both"
                                aria-expanded="mixed"
                                aria-haspopup="tree"
                                aria-activedescendant="old-active"
                            >
                        `,
                    );
                    const input = $.findOne('#autocomplete');
                    const autocomplete = UI.Autocomplete.init(input, {
                        data: ['One'],
                        minSearch: 0,
                    });
                    autocomplete.show();
                    window.disposedAutocomplete = autocomplete;
                });
                await page.evaluate(dispose);

                const input = page.locator('#autocomplete');
                await expect(input).toHaveAttribute('role', 'searchbox');
                await expect(input).toHaveAttribute('aria-controls', 'old-controls');
                await expect(input).toHaveAttribute('aria-autocomplete', 'both');
                await expect(input).toHaveAttribute('aria-expanded', 'mixed');
                await expect(input).toHaveAttribute('aria-haspopup', 'tree');
                await expect(input).toHaveAttribute('aria-activedescendant', 'old-active');
                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
                expect(await page.evaluate(() => ({
                    data: $.hasData('#autocomplete', 'autocomplete'),
                    node: window.disposedAutocomplete.node,
                    options: window.disposedAutocomplete.options,
                }))).toEqual({
                    data: false,
                    node: null,
                    options: null,
                });
            });
        }

        test('restores absent ARIA attributes and supports repeated disposal', async ({ page }) => {
            await page.evaluate(() => {
                const autocomplete = UI.Autocomplete.init($.findOne('#autocomplete'));
                autocomplete.dispose();
                autocomplete.dispose();
            });

            const input = page.locator('#autocomplete');
            for (const attribute of [
                'role',
                'aria-controls',
                'aria-autocomplete',
                'aria-expanded',
                'aria-haspopup',
                'aria-activedescendant',
            ]) {
                await expect(input).not.toHaveAttribute(attribute);
            }
        });

        test('preserves consumer input listeners registered before and after initialization', async ({ page }) => {
            const events = await page.evaluate(() => {
                const node = $.findOne('#autocomplete');
                const events = [];
                $.addEvent(node, 'input.ui.autocomplete', (event) => events.push(`before:${event.type}`));

                const instance = UI.Autocomplete.init(node);
                $.addEvent(node, 'input.ui.autocomplete', (event) => events.push(`after:${event.type}`));

                instance.dispose();
                instance.dispose();
                $.triggerEvent(node, 'input.ui.autocomplete');

                return events;
            });

            expect(events).toEqual(['before:input', 'after:input']);
        });

        test('can be reinitialized after disposal', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                UI.Autocomplete.init(input).dispose();
                window.autocomplete = UI.Autocomplete.init(input, {
                    data: ['Reinitialized'],
                    minSearch: 0,
                });
                window.autocomplete.show();
            });

            await expect(page.locator('.autocomplete-item')).toHaveText('Reinitialized');
        });

        test('disposes when the original input is removed', async ({ page }) => {
            expect(await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                const autocomplete = UI.Autocomplete.init(input, {
                    data: ['One'],
                    minSearch: 0,
                });
                autocomplete.show();
                $.remove(input);
                return { node: autocomplete.node, options: autocomplete.options };
            })).toEqual({ node: null, options: null });

            await expect(page.locator('#autocomplete')).toHaveCount(0);
            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
        });
    });

    test.describe('#hide', () => {
        for (const { name, hide } of [
            { name: 'class', hide: () => $.getData('#autocomplete', 'autocomplete').hide() },
            { name: 'QuerySet', hide: () => $('#autocomplete').autocomplete('hide') },
        ]) {
            test(`hides and detaches the menu (${name})`, async ({ page }) => {
                await page.evaluate(() => {
                    const autocomplete = UI.Autocomplete.init($.findOne('#autocomplete'), {
                        data: ['One'],
                        minSearch: 0,
                    });
                    autocomplete.show();
                });
                await page.evaluate(hide);

                await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
                await expect(page.locator('#autocomplete')).not.toHaveAttribute('aria-activedescendant');
                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            });
        }

        test('does nothing when the menu is already hidden', async ({ page }) => {
            await page.evaluate(() => {
                const autocomplete = UI.Autocomplete.init($.findOne('#autocomplete'));
                autocomplete.hide();
            });

            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
        });

        test('can cancel hiding', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                const autocomplete = UI.Autocomplete.init(input, {
                    data: ['One'],
                    minSearch: 0,
                });
                autocomplete.show();
                $.addEvent(input, 'hide.ui.autocomplete', () => false);
                autocomplete.hide();
            });

            await expect(page.locator('.autocomplete-menu')).toBeVisible();
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'true');
        });
    });

    test.describe('#show', () => {
        for (const { name, show } of [
            { name: 'class', show: () => $.getData('#autocomplete', 'autocomplete').show() },
            { name: 'QuerySet', show: () => $('#autocomplete').autocomplete('show') },
        ]) {
            test(`shows local results (${name})`, async ({ page }) => {
                await page.evaluate(() => {
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        data: ['One', 'Two'],
                        minSearch: 0,
                    });
                });
                await page.evaluate(show);

                await expect(page.locator('.autocomplete-menu')).toBeVisible();
                await expect(page.locator('.autocomplete-item')).toHaveCount(2);
                await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'true');
            });
        }

        test('does not duplicate an already visible menu', async ({ page }) => {
            await page.evaluate(() => {
                const autocomplete = UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One'],
                    minSearch: 0,
                });
                autocomplete.show();
                autocomplete.show();
            });

            await expect(page.locator('.autocomplete-menu')).toHaveCount(1);
            await expect(page.locator('.autocomplete-item')).toHaveCount(1);
        });

        for (const attribute of ['disabled', 'readonly']) {
            test(`does not show for a ${attribute} input`, async ({ page }) => {
                await page.evaluate((attribute) => {
                    const input = $.findOne('#autocomplete');
                    $.setAttribute(input, attribute, '');
                    UI.Autocomplete.init(input, { data: ['One'], minSearch: 0 }).show();
                }, attribute);

                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
                await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
            });
        }

        test('can cancel showing', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                const autocomplete = UI.Autocomplete.init(input, {
                    data: ['One'],
                    minSearch: 0,
                });
                $.addEvent(input, 'show.ui.autocomplete', () => false);
                autocomplete.show();
            });

            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
        });
    });

    test.describe('#toggle', () => {
        for (const { name, toggle } of [
            { name: 'class', toggle: () => window.autocomplete.toggle() },
            { name: 'QuerySet', toggle: () => $('#autocomplete').autocomplete('toggle') },
        ]) {
            test(`toggles the menu (${name})`, async ({ page }) => {
                await page.evaluate(() => {
                    window.autocomplete = UI.Autocomplete.init($.findOne('#autocomplete'), {
                        data: ['One'],
                        minSearch: 0,
                    });
                });
                await page.evaluate(toggle);
                await expect(page.locator('.autocomplete-menu')).toBeVisible();

                await page.evaluate(toggle);
                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            });
        }
    });
});
