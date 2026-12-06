import { expect, test } from 'vitest';

import { render } from '../../../test/render';
import { WALK } from '../lib/test-detail';
import { SummaryPanel } from './SummaryPanel';

test('shows each summary label with its value (spec activity-detail, "Walking activity")', async () => {
  const { container } = await render(<SummaryPanel detail={WALK} />);
  const text = container.textContent;
  expect(text).toContain('Pace');
  expect(text).toContain('10:00 min/km');
  expect(text).toContain('Speed');
  expect(text).toContain('6.0 km/h');
  expect(text).toContain('Fenix 3 HR');
});
