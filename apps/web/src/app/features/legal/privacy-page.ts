import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Datenschutzerklärung; operator, region and retention details are placeholders (roadmap D2). */
@Component({
  selector: 'einkaufio-privacy-page',
  imports: [RouterLink],
  templateUrl: './privacy-page.html',
  styleUrl: './legal.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrivacyPage {}
