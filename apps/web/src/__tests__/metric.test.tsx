import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Metric } from '@/components/Metric';

describe('a stat tile', () => {
  it('shows its number straight away, with no count-up from zero', () => {
    const { rerender } = render(<Metric title="Waiting" icon={null} value={16} />);
    expect(screen.getByText('16')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();

    rerender(<Metric title="Waiting" icon={null} value={17} />);
    expect(screen.getByText('17')).toBeInTheDocument();
  });

  it('formats the number as given', () => {
    render(<Metric title="Spend" icon={null} value={1234.5} format={(n) => `$${n.toFixed(2)}`} />);
    expect(screen.getByText('$1234.50')).toBeInTheDocument();
  });
});
