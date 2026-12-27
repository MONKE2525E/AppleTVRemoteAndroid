import { closePanels, closeTour, openPanel, usePanel } from '../src/shell/panels';
import { act, create } from 'react-test-renderer';
import { createElement } from 'react';

test('the tour closes once, even when Back and its own end arrive together', async () => {
  let top: string | null = null;
  const Probe = () => { top = usePanel(); return null; };
  await act(async () => { create(createElement(Probe)); });
  await act(async () => { openPanel('settings'); openPanel('tour'); });
  expect(top).toBe('tour');
  await act(async () => { closeTour(); closeTour(); });
  expect(top).toBe('settings');
  await act(async () => { closePanels(); });
});
