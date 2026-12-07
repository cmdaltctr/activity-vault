import { expect, test } from 'vitest';

import { render } from '../../../test/render';
import { WALK } from '../lib/test-detail';
import { SummaryPanel } from './SummaryPanel';

test('shows headline hero tiles for a walking activity', async () => {
  const { container } = await render(<SummaryPanel detail={WALK} />);
  const text = container.textContent;
  expect(text).toContain('Distance');
  expect(text).toContain('5.0 km');
  expect(text).toContain('Pace');
  expect(text).toContain('10:00 min/km');
  expect(text).toContain('Avg heart rate');
  expect(text).toContain('110 bpm');
});
