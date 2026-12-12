import { expect, test } from '#test';
import { setupAutocomplete } from '../setup/autocomplete.js';

test.describe('Autocomplete', () => {
    test.beforeEach(setupAutocomplete);

    test.describe('data option', () => {
        test('filters and sorts local data', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['Beta', 'alphabet', 'Alpha'],
                });
            });
            await page.locator('#autocomplete').fill('alp');

            await expect(page.locator('.autocomplete-item')).toHaveText(['Alpha', 'alphabet']);
        });

        for (const value of ['true', 'null', '001']) {
            test(`preserves the string value "${value}" when selected`, async ({ page }) => {
                await page.evaluate((value) => {
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        data: [value],
                        minSearch: 0,
                    }).show();
                }, value);
                await page.getByRole('option').click();

                await expect(page.locator('#autocomplete')).toHaveValue(value);
            });
        }

        test('ignores non-string data values', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One', null, 2, {}, 'Two'],
                    minSearch: 0,
                }).show();
            });

            await expect(page.locator('.autocomplete-item')).toHaveText(['One', 'Two']);
        });

        for (const { name, options } of [
            { name: 'omitted', options: {} },
            { name: 'null', options: { data: null } },
            { name: 'empty', options: { data: [] } },
        ]) {
            test(`handles ${name} data without opening`, async ({ page }) => {
                await page.evaluate((options) => {
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        ...options,
                        minSearch: 0,
                    }).show();
                }, options);

                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            });
        }

        test('reads local data from a data attribute', async ({ page }) => {
            await page.evaluate(() => {
                $.setDataset('#autocomplete', { uiData: ['One', 'Two'], uiMinSearch: 0 });
                UI.Autocomplete.init($.findOne('#autocomplete')).show();
            });

            await expect(page.locator('.autocomplete-item')).toHaveText(['One', 'Two']);
        });

        test('refreshes local results while the menu is open', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                $.focus(input);
                UI.Autocomplete.init(input, {
                    data: ['One', 'Two'],
                    minSearch: 0,
                }).show();
            });
            const input = page.locator('#autocomplete');
            await expect(page.locator('.autocomplete-item')).toHaveCount(2);
            await input.fill('tw');

            await expect(page.locator('.autocomplete-item')).toHaveText('Two');
        });
    });

    test.describe('matching and sorting', () => {
        test('matches case and accents and sorts by match position', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['xCAFÉ', 'Cafe', 'cafeteria'],
                });
            });
            await page.locator('#autocomplete').fill('cafe');

            await expect(page.locator('.autocomplete-item')).toHaveText(['Cafe', 'cafeteria', 'xCAFÉ']);
        });

        test('uses custom matching and sorting callbacks with component context', async ({ page }) => {
            const callbackData = await page.evaluate(() => {
                window.callbackData = [];
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One', 'Two'],
                    isMatch(value, term) {
                        window.callbackData.push(['match', this instanceof UI.Autocomplete, value, term]);
                        return true;
                    },
                    minSearch: 0,
                    sortResults(a, b, term) {
                        window.callbackData.push(['sort', this instanceof UI.Autocomplete, a, b, term]);
                        return b.localeCompare(a);
                    },
                }).show();
                return window.callbackData;
            });
            expect(callbackData.slice(0, 2)).toEqual([
                ['match', true, 'One', ''],
                ['match', true, 'Two', ''],
            ]);
            expect(callbackData[2][0]).toBe('sort');
            expect(callbackData[2][1]).toBe(true);
            expect(callbackData[2].slice(2, 4).sort()).toEqual(['One', 'Two']);
            expect(callbackData[2][4]).toBe('');

            await expect(page.locator('.autocomplete-item')).toHaveText(['Two', 'One']);
        });

        test('excludes results when isMatch throws', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One'],
                    isMatch() {
                        throw new Error('Match failed');
                    },
                    minSearch: 0,
                }).show();
            });

            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
        });

        test('uses default sorting when sortResults throws', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['Two', 'One'],
                    isMatch: () => true,
                    minSearch: 0,
                    sortResults() {
                        throw new Error('Sort failed');
                    },
                }).show();
            });

            await expect(page.locator('.autocomplete-menu')).toHaveCount(1);
            await expect(page.locator('.autocomplete-item')).toHaveText(['One', 'Two']);
        });
    });

    test.describe('minSearch option', () => {
        test('waits for minSearch and closes after deletion below it', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['Alpha'],
                    minSearch: 2,
                });
            });
            const input = page.locator('#autocomplete');
            await input.fill('a');
            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            await input.fill('al');
            await expect(page.locator('.autocomplete-menu')).toBeVisible();
            await input.fill('a');
            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
        });

        test('normalizes negative minSearch for local results', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One'],
                    minSearch: -1,
                }).show();
            });

            await expect(page.locator('.autocomplete-item')).toHaveText('One');
        });
    });

    test.describe('rendering and sanitization', () => {
        test('sanitizes string rendering', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One'],
                    minSearch: 0,
                    renderResult: () => '<strong>Safe</strong><script data-unsafe>Unsafe</script>',
                }).show();
            });

            await expect(page.locator('.autocomplete-item strong')).toHaveText('Safe');
            await expect(page.locator('[data-unsafe]')).toHaveCount(0);
        });

        test('appends DOM nodes without cloning', async ({ page }) => {
            expect(await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One'],
                    minSearch: 0,
                    renderResult(value) {
                        const node = $.create('em', { text: value });
                        window.renderedNode = node;
                        return node;
                    },
                }).show();
                return $.findOne('.autocomplete-item em') === window.renderedNode;
            })).toBe(true);

            await expect(page.locator('.autocomplete-item em')).toHaveText('One');
        });

        for (const { name, callbacks } of [
            { name: 'renderResult', callbacks: ['renderResult'] },
            { name: 'sanitize', callbacks: ['sanitize'] },
            { name: 'both rendering callbacks', callbacks: ['renderResult', 'sanitize'] },
        ]) {
            test(`falls back safely when ${name} throws`, async ({ page }) => {
                await page.evaluate((callbacks) => {
                    const options = {
                        data: ['One'],
                        minSearch: 0,
                        renderResult: () => '<strong>One</strong><script data-unsafe>Unsafe</script>',
                    };
                    for (const callback of callbacks) {
                        options[callback] = () => {
                            throw new Error(`${callback} failed`);
                        };
                    }
                    UI.Autocomplete.init($.findOne('#autocomplete'), options).show();
                }, callbacks);

                await expect(page.locator('.autocomplete-item')).toHaveText('One');
                await expect(page.locator('[data-unsafe]')).toHaveCount(0);
            });
        }

        for (const returnsItem of [false, true]) {
            test(`keeps an accessible empty item when renderResult returns ${returnsItem ? 'the item itself' : 'null'}`, async ({ page }) => {
                await page.evaluate((returnsItem) => {
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        data: ['One'],
                        minSearch: 0,
                        renderResult: (_, item) => returnsItem ? item : null,
                    }).show();
                }, returnsItem);

                const item = page.locator('.autocomplete-item');
                await expect(item).toHaveCount(1);
                await expect(item).toBeEmpty();
                await expect(item).toHaveAttribute('aria-label', 'One');
            });
        }
    });

    test.describe('customization', () => {
        test('uses customized component classes', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.classes.menu = 'autocomplete-menu custom-menu';
                UI.Autocomplete.classes.item = 'autocomplete-item custom-item';
                UI.Autocomplete.classes.focus = 'custom-focus';
                UI.Autocomplete.classes.show = 'show';
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    data: ['One'],
                    minSearch: 0,
                }).show();
            });

            await expect(page.locator('.autocomplete-menu')).toHaveClass('autocomplete-menu custom-menu show');
            await expect(page.locator('.autocomplete-item')).toHaveClass('autocomplete-item custom-item custom-focus');
        });

        test('reads option overrides from data attributes', async ({ page }) => {
            await page.evaluate(() => {
                $.setDataset('#autocomplete', {
                    uiData: ['One'],
                    uiDuration: 0,
                    uiFullWidth: true,
                    uiMaxHeight: '90px',
                    uiMinSearch: 0,
                });
                $.setStyle('#autocomplete', { boxSizing: 'border-box', inlineSize: '180px' });
                UI.Autocomplete.init($.findOne('#autocomplete')).show();
            });

            const menu = page.locator('.autocomplete-menu');
            const widths = await page.locator('#autocomplete, .autocomplete-menu').evaluateAll((nodes) =>
                nodes.map((node) => node.getBoundingClientRect().width),
            );
            expect(widths[1]).toBe(widths[0]);
            await expect(menu).toHaveCSS('max-height', '90px');
            await expect(menu.locator('.autocomplete-item')).toHaveText('One');
        });

        test('allows default option customization', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.defaults.data = ['Default result'];
                UI.Autocomplete.defaults.minSearch = 0;
                UI.Autocomplete.init($.findOne('#autocomplete')).show();
            });

            await expect(page.locator('.autocomplete-item')).toHaveText('Default result');
        });
    });
});
