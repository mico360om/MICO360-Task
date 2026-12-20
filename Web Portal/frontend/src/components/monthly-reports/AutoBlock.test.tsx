import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AutoBlock } from './AutoBlock';
import type { ReportFigures } from '../../api/monthly-reports';

const base: ReportFigures = {
  tasks: { opened: 5, finished: 4, overdue: 1, onTimePct: 80 },
  milestones: { due: 1, finished: 1 },
  health: { rag: null, reasons: [], counts: { GREEN: 2, AMBER: 1, RED: 0 } },
  risks: [{ code: 'late', text: 'Two tasks late', project: 'Contoso Tower' }],
  meetings: { held: 2, openActions: 1 },
  inspections: { done: 0, failedItems: 0 },
  kpis: [{ metric: 'onTime', value: 80, light: 'green' }],
  projectKpis: [],
  projects: 3,
};

describe('AutoBlock', () => {
  it('training and workload appear only when the server sends them (administrators and Training managers)', () => {
    const { container, rerender } = render(<AutoBlock block="training" label="Training" figures={base} last={null} />);
    expect(container.innerHTML).toBe('');
    rerender(<AutoBlock block="workload" label="Workload" figures={base} last={null} />);
    expect(container.innerHTML).toBe('');
    rerender(<AutoBlock block="workload" label="Workload" figures={{ ...base, workload: { openTasks: 12, people: 4 } }} last={null} />);
    expect(screen.getByText('People in the department').nextSibling!.textContent).toBe('4');
  });

  it('a department’s health is counts per colour; risks name their project; counts compare with last month', () => {
    render(<AutoBlock block="health" label="Health" figures={base} last={null} />);
    expect(screen.getByText('On track: 2')).toBeInTheDocument();
    render(<AutoBlock block="risks" label="Risks" figures={base} last={null} />);
    expect(screen.getByText('Contoso Tower')).toBeInTheDocument();
    render(<AutoBlock block="tasks" label="Tasks" figures={base} last={{ ...base, tasks: { opened: 5, finished: 2, overdue: 3, onTimePct: 60 } }} />);
    const overdue = document.querySelector('[data-figure="tasks.overdue"]')!;
    expect(overdue.querySelector('[data-compare="down"] .text-success')).not.toBeNull();
  });

  it('no figures yet: says so', () => {
    render(<AutoBlock block="tasks" label="Tasks" figures={null} last={null} />);
    expect(screen.getByText('The figures aren’t available yet.')).toBeInTheDocument();
  });
});
