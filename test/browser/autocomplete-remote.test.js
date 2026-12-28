import { expect, test } from '#test';

test.describe('Autocomplete remote results', () => {
    test.beforeEach(async ({ page }) => {
        await page.evaluate((markup) => {
            $.setHtml(document.body, markup);
        }, '<input id="autocomplete">');
    });

    test('stops rendering when a result callback starts another search', async ({ page }) => {
        await page.evaluate(() => {
            const input = $.findOne('#autocomplete');
            $.focus(input);
            window.rendered = [];
            window.terms = [];
            UI.Autocomplete.init(input, {
                minSearch: 0,
                debounce: 0,
                getResults({ term }) {
                    window.terms.push(term || '');
                    return term ? new Promise(() => {}) : { results: ['Old', 'Other'] };
                },
                renderResult(item) {
                    window.rendered.push(item);
                    if (!input.value) {
                        input.value = 'new';
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                    return item;
                },
            }).show();
        });

        await expect.poll(() => page.evaluate(() => window.terms)).toEqual(['', 'new']);
        expect(await page.evaluate(() => window.rendered)).toEqual(['Old']);
        await expect(page.getByRole('option')).toHaveText('Loading..');
        await expect(page.getByRole('option')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('.autocomplete-menu')).toHaveAttribute('aria-busy', 'true');
    });

    test.describe('responses', () => {
        test('loads asynchronous results with request options', async ({ page }) => {
            await page.evaluate(() => {
                window.payloads = [];
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults(options) {
                        window.payloads.push({
                            aborted: options.signal.aborted,
                            offset: options.offset,
                            term: options.term,
                        });
                        return Promise.resolve({ results: ['Async'] });
                    },
                    minSearch: 0,
                }).show();
            });

            await expect(page.locator('.autocomplete-item')).toHaveText('Async');
            expect(await page.evaluate(() => window.payloads)).toEqual([
                { aborted: false, offset: 0, term: undefined },
            ]);
            await expect(page.locator('.autocomplete-menu')).toHaveAttribute('aria-busy', 'false');
        });

        test('does not suppress Enter while replacement results are loading', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                $.focus(input);
                UI.Autocomplete.init(input, {
                    debounce: 0,
                    getResults: ({ term }) => term ?
                        new Promise(() => {}) :
                        Promise.resolve({ results: ['One'] }),
                    minSearch: 0,
                }).show();
            });

            const input = page.locator('#autocomplete');
            await expect(page.locator('.autocomplete-item')).toHaveText('One');
            await expect(input).toHaveAttribute('aria-activedescendant', /.+/);
            await input.fill('new');
            await expect(page.locator('.autocomplete-menu')).toHaveAttribute('aria-busy', 'true');
            await expect(input).not.toHaveAttribute('aria-activedescendant');

            const allowed = await input.evaluate((node) => node.dispatchEvent(
                new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }),
            ));
            expect(allowed).toBe(true);
            await expect(input).toHaveValue('new');
        });

        for (const { target, property } of [
            { target: '#autocomplete', property: 'readOnly' },
            { target: '#autocomplete', property: 'disabled' },
            { target: '#fields', property: 'disabled' },
        ]) {
            test(`aborts pending results when ${target}.${property} changes and ignores late responses`, async ({ page }) => {
                await page.evaluate(() => {
                    $.setHtml(document.body, '<fieldset id="fields"><input id="autocomplete"></fieldset>');
                    window.request = null;
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        debounce: 0,
                        getResults(options) {
                            return new Promise((resolve) => {
                                window.request = { options, resolve };
                            });
                        },
                        minSearch: 0,
                    }).show();
                });
                await expect.poll(() => page.evaluate(() => Boolean(window.request))).toBe(true);
                await page.evaluate(({ target, property }) => {
                    $.setProperty(target, property, true);
                    window.request.resolve({ results: ['Late'] });
                }, { target, property });

                await expect.poll(() => page.evaluate(() => window.request.options.signal.aborted)).toBe(true);
                await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
                await expect(page.locator('#autocomplete')).toHaveValue('');
                await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
            });
        }

        test('closes after an empty response', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults: () => Promise.resolve({ results: [] }),
                    minSearch: 0,
                }).show();
            });

            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
        });

        for (const { name, response } of [
            { name: 'missing', response: undefined },
            { name: 'null', response: null },
            { name: 'missing results', response: {} },
            { name: 'non-array results', response: { results: 'One' } },
            { name: 'non-string result', response: { results: [1] } },
        ]) {
            test(`treats a ${name} response as an error`, async ({ page }) => {
                await page.evaluate((response) => {
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        debounce: 0,
                        getResults: () => Promise.resolve(response),
                        minSearch: 0,
                    }).show();
                }, response);

                await expect(page.locator('.autocomplete-menu [aria-disabled="true"]')).toHaveText('Error loading data.');
                await expect(page.locator('.autocomplete-menu')).toHaveAttribute('aria-busy', 'false');
            });
        }
    });

    test.describe('loading, errors, and retry', () => {
        test('reports invalid rendered DOM separately from a provider failure', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                $.addEvent(input, 'rendererror.ui.autocomplete', (event) => window.failure = event.detail.error.name);
                UI.Autocomplete.init(input, {
                    minSearch: 0,
                    debounce: 0,
                    getResults: () => ({ results: ['One', 'Two'] }),
                    renderResult(value, item) {
                        if (value === 'Two') {
                            // Returning the item's parent would create a cycle.
                            const parent = document.createElement('div');
                            parent.append(item);
                            return parent;
                        }
                        return value;
                    },
                }).show();
            });
            await expect.poll(() => page.evaluate(() => window.failure)).toBe('HierarchyRequestError');
            await expect(page.getByRole('option')).toHaveCount(0);
            await expect(page.getByRole('listbox')).toHaveAttribute('aria-busy', 'false');
        });

        test('uses accessible loading and error options', async ({ page }) => {
            await page.evaluate(() => {
                window.rejectRequest = null;
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults() {
                        return new Promise((_, reject) => {
                            window.rejectRequest = reject;
                        });
                    },
                    minSearch: 0,
                }).show();
            });

            const status = page.locator('.autocomplete-menu [aria-disabled="true"]');
            await expect(status).toHaveAttribute('role', 'option');
            await expect(status).toHaveAttribute('aria-live', 'polite');
            await expect(status).toHaveText('Loading..');
            await expect(page.locator('.autocomplete-menu')).toHaveAttribute('aria-busy', 'true');
            await expect.poll(() => page.evaluate(() => typeof window.rejectRequest)).toBe('function');
            await page.evaluate(() => window.rejectRequest(new Error('Failed')));
            await expect(status).toHaveText('Error loading data.');
            await expect(page.locator('.autocomplete-menu')).toHaveAttribute('aria-busy', 'false');
        });

        test('uses custom loading and error messages', async ({ page }) => {
            await page.evaluate(() => {
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults: () => new Promise((_, reject) => {
                        window.rejectRequest = reject;
                    }),
                    lang: { error: 'Custom error', loading: 'Custom loading' },
                    minSearch: 0,
                }).show();
            });

            await expect(page.locator('[aria-disabled="true"]')).toHaveText('Custom loading');
            await expect.poll(() => page.evaluate(() => typeof window.rejectRequest)).toBe('function');
            await page.evaluate(() => window.rejectRequest(new Error('Failed')));
            await expect(page.locator('[aria-disabled="true"]')).toHaveText('Custom error');
        });

        for (const { name, setup } of [
            {
                name: 'rejected',
                setup: () => UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults: () => Promise.reject(new Error('Rejected')),
                    minSearch: 0,
                }).show(),
            },
            {
                name: 'thrown',
                setup: () => UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults() {
                        throw new Error('Thrown');
                    },
                    minSearch: 0,
                }).show(),
            },
        ]) {
            test(`renders ${name} provider errors`, async ({ page }) => {
                await page.evaluate(setup);
                await expect(page.locator('.autocomplete-menu [aria-disabled="true"]')).toHaveText('Error loading data.');
                await expect(page.locator('.autocomplete-menu')).toHaveAttribute('aria-busy', 'false');
            });
        }

        test('retries from an error option with the keyboard', async ({ page }) => {
            await page.evaluate(() => {
                window.calls = 0;
                const input = $.findOne('#autocomplete');
                $.focus(input);
                UI.Autocomplete.init(input, {
                    debounce: 0,
                    getResults() {
                        window.calls++;
                        return window.calls === 1 ?
                            Promise.reject(new Error('Failed')) :
                            Promise.resolve({ results: ['Recovered'] });
                    },
                    minSearch: 0,
                }).show();
            });
            const input = page.locator('#autocomplete');
            await expect(page.locator('[aria-live="polite"]')).toHaveText('Error loading data.');
            await input.press('ArrowDown');

            await expect(page.locator('.autocomplete-item')).toHaveText('Recovered');
            expect(await page.evaluate(() => window.calls)).toBe(2);
        });
    });

    test.describe('cancellation', () => {
        test('aborts before calling the cancel hook once and ignores a late rejection', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                $.focus(input);
                window.cancelled = [];
                UI.Autocomplete.init(input, {
                    minSearch: 0,
                    debounce: 0,
                    getResults({ signal, term }) {
                        if (term) {
                            return { results: ['Fresh'] };
                        }
                        const pending = new Promise((_, reject) => window.rejectOld = reject);
                        pending.cancel = async () => {
                            window.cancelled.push(signal.aborted);
                            throw new Error('Cancellation failed');
                        };
                        return pending;
                    },
                }).show();
            });

            await expect.poll(() => page.evaluate(() => Boolean(window.rejectOld))).toBe(true);
            await page.locator('#autocomplete').fill('new');
            await expect(page.getByRole('option')).toHaveText('Fresh');
            await page.evaluate(() => window.rejectOld(new Error('Late failure')));
            await expect(page.getByRole('option')).toHaveText('Fresh');
            await expect(page.getByRole('listbox')).toHaveAttribute('aria-busy', 'false');
            await page.evaluate(() => $('#autocomplete').autocomplete('dispose'));
            expect(await page.evaluate(() => window.cancelled)).toEqual([true]);
        });

        test('cancels a hook returned after the provider disposes its own control', async ({ page }) => {
            await page.evaluate(() => {
                window.cancelled = [];
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    minSearch: 0,
                    debounce: 0,
                    getResults({ signal }) {
                        this.dispose();
                        const pending = new Promise(() => {});
                        pending.cancel = () => window.cancelled.push(signal.aborted);
                        return pending;
                    },
                }).show();
            });

            await expect.poll(() => page.evaluate(() => window.cancelled)).toEqual([true]);
            await expect(page.getByRole('listbox')).toHaveCount(0);
            await expect(page.locator('#autocomplete')).not.toHaveAttribute('aria-controls');
        });

        test('aborts the search only when the owning form accepts a reset', async ({ page }) => {
            await page.evaluate(() => {
                const field = $.findOne('#autocomplete');
                const form = document.createElement('form');
                form.id = 'owner';
                document.body.append(form);
                field.setAttribute('form', 'owner');

                UI.Autocomplete.init(field, {
                    debounce: 0,
                    minSearch: 0,
                    getResults({ signal }) {
                        window.signal = signal;
                        return new Promise((_, reject) => {
                            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                        });
                    },
                }).show();
                form.addEventListener('reset', (event) => event.preventDefault(), { once: true });
            });

            await expect.poll(() => page.evaluate(() => window.signal instanceof window.AbortSignal)).toBe(true);
            const owner = page.locator('#owner');
            await owner.evaluate((form) => {
                form.reset();
                return new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(await page.evaluate(() => window.signal.aborted)).toBe(false);

            await owner.evaluate((form) => form.reset());
            await expect.poll(() => page.evaluate(() => window.signal.aborted)).toBe(true);
            await expect(page.getByRole('listbox')).toHaveCount(0);
        });

        test('aborts stale requests and ignores stale responses', async ({ page }) => {
            await page.evaluate(() => {
                window.requests = [];
                const input = $.findOne('#autocomplete');
                $.focus(input);
                UI.Autocomplete.init(input, {
                    debounce: 0,
                    getResults(options) {
                        return new Promise((resolve) => {
                            window.requests.push({ options, resolve });
                        });
                    },
                    minSearch: 0,
                }).show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.locator('#autocomplete').fill('new');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            expect(await page.evaluate(() => window.requests[0].options.signal.aborted)).toBe(true);

            await page.evaluate(() => {
                window.requests[0].resolve({ results: ['Stale'] });
                window.requests[1].resolve({ results: ['Fresh'] });
            });
            await expect(page.locator('.autocomplete-item')).toHaveText('Fresh');
        });

        test('aborts requests when hidden without rendering an error', async ({ page }) => {
            await page.evaluate(() => {
                window.requests = [];
                window.autocomplete = UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults(options) {
                        return new Promise((_, reject) => {
                            window.requests.push({ options, reject });
                        });
                    },
                    minSearch: 0,
                });
                window.autocomplete.show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => {
                window.autocomplete.hide();
                window.requests[0].reject(new Error('Aborted'));
            });

            expect(await page.evaluate(() => window.requests[0].options.signal.aborted)).toBe(true);
            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
        });

        test('aborts a request when deletion drops below minSearch', async ({ page }) => {
            await page.evaluate(() => {
                window.requests = [];
                const input = $.findOne('#autocomplete');
                $.setValue(input, 'ab');
                $.focus(input);
                UI.Autocomplete.init(input, {
                    debounce: 0,
                    getResults(options) {
                        return new Promise((resolve) => window.requests.push({ options, resolve }));
                    },
                    minSearch: 2,
                }).show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.locator('#autocomplete').fill('a');

            expect(await page.evaluate(() => window.requests[0].options.signal.aborted)).toBe(true);
            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
        });

        test('aborts a pending request and ignores post-disposal completion', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                window.requests = [];
                window.autocomplete = UI.Autocomplete.init(input, {
                    debounce: 0,
                    getResults(options) {
                        return new Promise((resolve) => {
                            window.requests.push({ options, resolve });
                        });
                    },
                    minSearch: 0,
                });
                window.autocomplete.show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => {
                window.autocomplete.dispose();
                window.requests[0].resolve({ results: ['Late'] });
            });

            expect(await page.evaluate(() => window.requests[0].options.signal.aborted)).toBe(true);
            await expect(page.locator('.autocomplete-menu')).toHaveCount(0);
        });
    });

    test.describe('pagination', () => {
        test('loads paginated results and preserves focus when scrolling', async ({ page }) => {
            await page.evaluate(() => {
                window.payloads = [];
                const firstPage = Array.from({ length: 20 }, (_, index) => `First ${index}`);
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: 0,
                    getResults(options) {
                        window.payloads.push({ offset: options.offset, term: options.term });
                        return Promise.resolve(options.offset ?
                            { results: ['Second page'], showMore: false } :
                            { results: firstPage, showMore: true });
                    },
                    maxHeight: '80px',
                    minSearch: 0,
                }).show();
            });
            await expect(page.locator('.autocomplete-item')).toHaveCount(20);
            const input = page.locator('#autocomplete');
            const focused = page.locator('.autocomplete-item').nth(1);
            await input.focus();
            await input.press('ArrowDown');
            const focusedId = await focused.getAttribute('id');
            await expect(input).toHaveAttribute('aria-activedescendant', focusedId);
            await page.locator('.autocomplete-menu').evaluate((menu) => {
                $.setScrollY(menu, $.height(menu, { boxSize: $.SCROLL_BOX }));
                $.triggerEvent(menu, 'scroll', { bubbles: false, cancelable: false });
            });
            await expect(page.locator('.autocomplete-item')).toHaveCount(21);
            await expect(page.locator('.autocomplete-item').last()).toHaveText('Second page');
            await expect(focused).toHaveClass(/\bfocus\b/);
            await expect(input).toHaveAttribute('aria-activedescendant', focusedId);
            await input.press('Enter');
            await expect(input).toHaveValue('First 1');
            expect(await page.evaluate(() => window.payloads)).toEqual([
                { offset: 0, term: undefined },
                { offset: 20, term: undefined },
            ]);
        });

        test('aborts pagination when the term changes', async ({ page }) => {
            await page.evaluate(() => {
                window.requests = [];
                const input = $.findOne('#autocomplete');
                $.setValue(input, 'a');
                $.focus(input);
                UI.Autocomplete.init(input, {
                    debounce: 0,
                    getResults(options) {
                        return new Promise((resolve) => {
                            window.requests.push({ options, resolve });
                        });
                    },
                    maxHeight: '80px',
                }).show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => {
                const results = Array.from({ length: 20 }, (_, index) => `A ${index}`);
                window.requests[0].resolve({ results, showMore: true });
            });
            await expect(page.locator('.autocomplete-item')).toHaveCount(20);
            await page.locator('.autocomplete-menu').evaluate((menu) => {
                $.setScrollY(menu, $.height(menu, { boxSize: $.SCROLL_BOX }));
                $.triggerEvent(menu, 'scroll', { bubbles: false, cancelable: false });
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            await page.locator('#autocomplete').fill('b');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(3);

            expect(await page.evaluate(() => window.requests[1].options.signal.aborted)).toBe(true);
            await page.evaluate(() => {
                window.requests[1].resolve({ results: ['Stale page'] });
                window.requests[2].resolve({ results: ['B result'] });
            });
            await expect(page.locator('.autocomplete-item')).toHaveText('B result');
        });

        test.describe('scroll timing', () => {
            test.use({ mockClock: true });

            test('does not paginate while scrolling away from the end', async ({ page }) => {
                await page.evaluate(() => {
                    window.calls = 0;
                    const firstPage = Array.from({ length: 20 }, (_, index) => `Result ${index}`);
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        debounce: 0,
                        getResults(options) {
                            window.calls++;
                            return Promise.resolve(options.offset ?
                                { results: ['Unexpected'] } :
                                { results: firstPage, showMore: true });
                        },
                        maxHeight: '80px',
                        minSearch: 0,
                    }).show();
                });
                await page.clock.runFor(1);
                await expect(page.locator('.autocomplete-item')).toHaveCount(20);
                await page.locator('.autocomplete-menu').evaluate((menu) => {
                    $.setScrollY(menu, 0);
                    $.triggerEvent(menu, 'scroll', { bubbles: false, cancelable: false });
                });
                await page.clock.runFor(350);

                expect(await page.evaluate(() => window.calls)).toBe(1);
                await expect(page.locator('.autocomplete-item')).toHaveCount(20);
            });

            test('stops pagination after an empty page', async ({ page }) => {
                await page.evaluate(() => {
                    window.calls = 0;
                    const firstPage = Array.from({ length: 20 }, (_, index) => `Result ${index}`);
                    UI.Autocomplete.init($.findOne('#autocomplete'), {
                        debounce: 0,
                        getResults(options) {
                            window.calls++;
                            return Promise.resolve(options.offset ?
                                { results: [], showMore: true } :
                                { results: firstPage, showMore: true });
                        },
                        maxHeight: '80px',
                        minSearch: 0,
                    }).show();
                });
                await page.clock.runFor(1);
                await expect(page.locator('.autocomplete-item')).toHaveCount(20);
                const menu = page.locator('.autocomplete-menu');
                await menu.evaluate((node) => {
                    $.setScrollY(node, $.height(node, { boxSize: $.SCROLL_BOX }));
                    $.triggerEvent(node, 'scroll', { bubbles: false, cancelable: false });
                });
                await page.clock.runFor(350);
                await menu.evaluate((node) => {
                    $.triggerEvent(node, 'scroll', { bubbles: false, cancelable: false });
                });
                await page.clock.runFor(350);

                expect(await page.evaluate(() => window.calls)).toBe(2);
                await expect(page.locator('.autocomplete-item')).toHaveCount(20);
            });
        });
    });

    test.describe('debounce', () => {
        test.use({ mockClock: true });

        for (const action of ['show', 'input', 'ArrowDown']) {
            test(`keeps a new search started immediately after reset via ${action}`, async ({ page }) => {
                await page.evaluate((action) => {
                    const input = $.findOne('#autocomplete');
                    const form = document.createElement('form');
                    document.body.append(form);
                    form.append(input);
                    input.focus();
                    window.terms = [];
                    const instance = UI.Autocomplete.init(input, {
                        debounce: 0,
                        getResults({ term }) {
                            window.terms.push(term);
                            return { results: [term] };
                        },
                    });

                    form.reset();
                    input.value = 'Fresh';

                    if (action === 'show') {
                        instance.show();
                    } else if (action === 'input') {
                        input.dispatchEvent(new Event('input'));
                    } else {
                        input.dispatchEvent(new KeyboardEvent('keydown', { key: action }));
                    }
                }, action);

                await page.clock.runFor(50);
                expect(await page.evaluate(() => window.terms)).toEqual(['Fresh']);
                await expect(page.locator('.autocomplete-item')).toHaveText('Fresh');
            });
        }

        test('cancels queued input from before an accepted reset', async ({ page }) => {
            await page.evaluate(() => {
                const input = $.findOne('#autocomplete');
                const form = document.createElement('form');
                document.body.append(form);
                form.append(input);
                input.focus();
                input.defaultValue = 'Default';
                window.terms = [];
                UI.Autocomplete.init(input, {
                    debounce: 0,
                    getResults({ term }) {
                        window.terms.push(term);
                        return { results: [term] };
                    },
                });

                input.value = 'Old';
                input.dispatchEvent(new Event('input'));
                form.reset();
            });

            await page.clock.runFor(50);
            expect(await page.evaluate(() => window.terms)).toEqual([]);
            await expect(page.locator('#autocomplete')).toHaveAttribute('aria-expanded', 'false');
        });

        test('debounces rapid typing and requests only the latest term', async ({ page }) => {
            await page.evaluate(() => {
                window.terms = [];
                const input = $.findOne('#autocomplete');
                $.focus(input);
                UI.Autocomplete.init(input, {
                    debounce: 120,
                    getResults(options) {
                        window.terms.push(options.term);
                        return Promise.resolve({ results: [options.term] });
                    },
                    minSearch: 1,
                });
            });
            const input = page.locator('#autocomplete');
            await input.fill('a');
            await page.clock.runFor(60);
            await input.fill('ab');
            await page.clock.runFor(60);
            await input.fill('abc');
            await page.clock.runFor(119);
            expect(await page.evaluate(() => window.terms.length)).toBe(0);
            await page.clock.runFor(2);
            await expect(page.locator('.autocomplete-item')).toHaveText('abc');
            expect(await page.evaluate(() => window.terms)).toEqual(['abc']);
        });

        test('normalizes negative debounce for provider requests', async ({ page }) => {
            const calls = await page.evaluate(() => {
                window.calls = 0;
                UI.Autocomplete.init($.findOne('#autocomplete'), {
                    debounce: -1,
                    getResults() {
                        window.calls++;
                        return { results: ['One'] };
                    },
                    minSearch: 0,
                }).show();
                return window.calls;
            });
            expect(calls).toBe(0);
            await page.clock.runFor(1);

            expect(await page.evaluate(() => window.calls)).toBe(1);
            await expect(page.locator('.autocomplete-item')).toHaveText('One');
        });
    });
});
