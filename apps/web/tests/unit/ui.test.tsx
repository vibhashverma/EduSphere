import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Alert, Input, Pagination, ProgressBar, Tabs } from '@/components/ui';
import { courseSchema, fieldErrors, loginSchema, money, registerSchema, submissionSchema } from '@/lib/schemas';

describe('form validation schemas', () => {
  it('login requires email format and password', () => {
    expect(fieldErrors(loginSchema, { email: '', password: '' })).toEqual({ email: 'Email is required', password: 'Password is required' });
    expect(fieldErrors(loginSchema, { email: 'nope', password: 'x' })).toEqual({ email: 'Enter a valid email address' });
    expect(fieldErrors(loginSchema, { email: 'a@b.co', password: 'x' })).toBeNull();
  });
  it('register enforces name and 8+ char password', () => {
    expect(fieldErrors(registerSchema, { fullName: ' ', email: 'a@b.co', password: 'short' })).toMatchObject({ fullName: 'Name is required', password: 'Use at least 8 characters' });
  });
  it('course price cannot be negative; submission needs content', () => {
    expect(fieldErrors(courseSchema, { title: 'T', description: '', priceCents: -1 })).toEqual({ priceCents: 'Price cannot be negative' });
    expect(fieldErrors(submissionSchema, { body: '   ' })).toEqual({ body: 'Write your answer or attach a file' });
  });
  it('formats money', () => { expect(money(0)).toBe('Free'); expect(money(4900)).toBe('$49.00'); });
});

describe('accessible components', () => {
  it('Input links label, error text and aria-invalid', () => {
    render(<Input label="Email" error="Enter a valid email address" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid email address');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address');
  });
  it('Alert uses role=alert for errors and role=status otherwise', () => {
    const { rerender } = render(<Alert>boom</Alert>);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    rerender(<Alert kind="success">ok</Alert>);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
  it('ProgressBar exposes value to assistive tech', () => {
    render(<ProgressBar value={40} label="Course progress" />);
    expect(screen.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '40');
  });
  it('Pagination disables boundaries and reports changes; hidden for a single page', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<Pagination page={1} totalPages={3} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onChange).toHaveBeenCalledWith(2);
    rerender(<Pagination page={1} totalPages={1} onChange={onChange} />);
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull();
  });
  it('Tabs support arrow-key navigation and manage tabindex/aria-selected', async () => {
    function Demo() { const [t, setT] = useState('a'); return <Tabs active={t} onChange={setT} tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} />; }
    render(<Demo />);
    const a = screen.getByRole('tab', { name: 'A' });
    expect(a).toHaveAttribute('aria-selected', 'true');
    a.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'B' })).toHaveAttribute('aria-selected', 'true');
  });
});
