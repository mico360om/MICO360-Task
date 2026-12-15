import { describe, it, expect } from 'vitest';
import { displayName, initialsOf, profileHints, urgentChoiceFrom, urgentSwitches } from './profile';

describe('profile hints', () => {
  it('asks for a mobile number only while texts can be sent, and for a photo', () => {
    expect(profileHints({ avatarUrl: null, phone: null, textsAvailable: true })).toEqual(['phone', 'photo']);
    expect(profileHints({ avatarUrl: null, phone: null, textsAvailable: false })).toEqual(['photo']);
    expect(profileHints({ avatarUrl: '/a.png', phone: '+96891234567', textsAvailable: true })).toEqual([]);
  });
});

describe('names', () => {
  it('the full name, else the username; initials from the name', () => {
    expect(displayName({ firstName: 'Sara', lastName: 'Ahmed', username: 'sara' })).toBe('Sara Ahmed');
    expect(displayName({ firstName: '', lastName: '', username: 'sara' })).toBe('sara');
    expect(initialsOf({ firstName: 'Sara', lastName: 'Ahmed', username: 'x' })).toBe('SA');
    expect(initialsOf({ username: 'omar' })).toBe('OM');
  });
});

describe('Super Urgent alerts: switches ↔ the saved choice', () => {
  it('reads the choice as two switches', () => {
    expect(urgentSwitches({ smsUrgent: false, urgentChannel: 'BOTH' })).toEqual({ sms: false, whatsapp: false });
    expect(urgentSwitches({ smsUrgent: true })).toEqual({ sms: true, whatsapp: false });
    expect(urgentSwitches({ smsUrgent: true, urgentChannel: 'WHATSAPP' })).toEqual({ sms: false, whatsapp: true });
    expect(urgentSwitches({ smsUrgent: true, urgentChannel: 'BOTH' })).toEqual({ sms: true, whatsapp: true });
  });
  it('makes the choice from the switches, keeping the channel when both go off', () => {
    expect(urgentChoiceFrom({ sms: true, whatsapp: true }, 'SMS')).toEqual({ smsUrgent: true, urgentChannel: 'BOTH' });
    expect(urgentChoiceFrom({ sms: false, whatsapp: true }, 'SMS')).toEqual({ smsUrgent: true, urgentChannel: 'WHATSAPP' });
    expect(urgentChoiceFrom({ sms: false, whatsapp: false }, 'WHATSAPP')).toEqual({ smsUrgent: false, urgentChannel: 'WHATSAPP' });
  });
});
