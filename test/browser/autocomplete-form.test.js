import { expect, test } from '#test';

test.describe('Autocomplete form ownership', () => {
    for (const placement of ['inside', 'outside']) {
        test(`keeps the value and validity in sync ${placement} the owning form`, async ({ page }) => {
            const instance = await page.evaluateHandle((placement) => {
                $.setHtml(document.body,
                    '<form id="owner"><label for="field">Fruit</label>' +
                    '<input id="field" name="fruit" required>' +
                    '<button type="reset">Reset</button></form>',
                );

                const field = $.findOne('#field');
                if (placement === 'outside') {
                    field.setAttribute('form', 'owner');
                    document.body.append(field);
                }

                return UI.Autocomplete.init(field, { data: ['Apple', 'Banana'], minSearch: 1 });
            }, placement);

            const readState = () => instance.evaluate((control) => {
                const form = $.findOne('#owner');
                return {
                    value: control.node.value,
                    submitted: new FormData(form).get('fruit'),
                    valid: form.checkValidity(),
                };
            });

            const initial = { value: '', submitted: '', valid: false };
            expect(await readState()).toEqual(initial);

            const fruit = page.getByRole('combobox', { name: 'Fruit' });
            await fruit.click();
            await fruit.pressSequentially('Ban');
            await expect(page.getByRole('option', { name: 'Banana' })).toBeVisible();
            await fruit.press('ArrowDown');
            await fruit.press('Enter');
            await expect(fruit).toHaveAttribute('aria-expanded', 'false');

            await expect.poll(readState).toEqual({ value: 'Banana', submitted: 'Banana', valid: true });
            await page.getByRole('button', { name: 'Reset' }).click();
            await expect.poll(readState).toEqual(initial);
        });
    }
});
