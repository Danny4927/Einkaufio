import { ApiError } from '../../core/api/api-error';

/** German, user-facing text for failed household and invitation actions. */
export function householdFailureText(error: ApiError): string {
  switch (error.code) {
    case 'household_limit_reached':
      return 'Du kannst höchstens 5 Haushalten angehören.';
    case 'member_limit_reached':
      return 'Der Haushalt hat bereits die maximale Anzahl an Mitgliedern.';
    case 'list_limit_reached':
      return 'Der Haushalt hat bereits die maximale Anzahl an Listen.';
    case 'invitation_limit_reached':
      return 'Es gibt bereits 5 gültige Einladungen. Widerrufe zuerst eine.';
    case 'already_member':
      return 'Du bist bereits Mitglied dieses Haushalts.';
    case 'owner_must_transfer_ownership':
      return 'Als Besitzer musst du den Haushalt zuerst übertragen oder löschen.';
    case 'version_conflict':
      return 'Der Haushalt wurde zwischenzeitlich geändert. Die Ansicht ist jetzt aktuell – bitte versuche es erneut.';
    default:
      break;
  }
  switch (error.kind) {
    case 'conflict':
      return 'Der Haushalt wurde zwischenzeitlich geändert. Die Ansicht ist jetzt aktuell – bitte versuche es erneut.';
    case 'forbidden':
      return 'Dafür fehlt dir die Berechtigung.';
    case 'not-found':
      return 'Den Haushalt gibt es nicht (mehr) oder du bist kein Mitglied.';
    case 'invalid':
    case 'too-large':
      return 'Die Eingabe ist ungültig.';
    case 'rate-limited':
      return 'Zu viele Anfragen. Bitte warte einen Moment.';
    case 'network':
      return 'Keine Verbindung. Änderungen sind offline nicht möglich.';
    default:
      return 'Das hat nicht geklappt. Bitte versuche es erneut.';
  }
}

export function roleLabel(role: 'OWNER' | 'MEMBER'): string {
  return role === 'OWNER' ? 'Besitzer' : 'Mitglied';
}
