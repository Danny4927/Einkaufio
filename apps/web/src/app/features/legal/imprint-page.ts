import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Impressum (§ 5 DDG). Operator data is a placeholder until the operator is known (roadmap D2). */
@Component({
  selector: 'einkaufio-imprint-page',
  templateUrl: './imprint-page.html',
  styleUrl: './legal.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImprintPage {}
