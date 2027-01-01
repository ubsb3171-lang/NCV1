import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import GlobalErrorNotice from '../GlobalErrorNotice.svelte';

describe('GlobalErrorNotice', () => {
  afterEach(() => cleanup());

  it('shows a short dismissible notice without exposing error details', async () => {
    render(GlobalErrorNotice);
    window.dispatchEvent(new Event('nova-global-error'));

    expect(
      await screen.findByText('အက်ပ်တွင် ပြဿနာတစ်ခု ဖြစ်နေပါသည်။ ပြန်ကြိုးစားပါ။'),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Dismiss error notice' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
