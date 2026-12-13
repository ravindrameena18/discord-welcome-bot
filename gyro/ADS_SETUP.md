# Gyro advertising

Monetag Direct Link 12477554 opens only on an explicit View ad click. Only the shared player home includes the HTTPS link. Android and Windows hand external navigation to the default browser. No reward, notification permission, or automatic redirect is associated with this link. Do not test by generating ad clicks.

The download page only embeds In-Page Push 12477534. The shared Android, Windows and web player home also embeds Vignette 12481995. Set GYRO_MONETAG_LANDING_IPP=0 to disable both. The player loads one vignette tag. Only provider display events open the modal on an active home screen. There is no timed reload or guaranteed repeat interval.

Serve only gyro/ad-host on the dedicated gyro-esports-offers.onrender.com static site. Never move these scripts onto the player origin. Use a separate cross-origin frame with restricted device permissions. The provider does not serve these formats in sandboxed frames. Navigation after a click is subject to browser or native shell restrictions. Do not click live ads during testing.

The banner stays mounted once. Monetag controls subsequent delivery. The static Gyro promotion fills gaps without requesting additional impressions.

## Optional player formats (disabled by default)

Confirm the separate ad host is approved for the supplied zones before publishing. Copy the relevant ad-templates HTML to ad-host, replacing the provider-tag comment with the reviewed official snippet. Deploy and verify the dedicated host first. Never copy a provider service worker into the player or admin site.

- GYRO_AD_POPUNDER=1 requires ad-host/popunder.html with OnClick zone 12477538.
- GYRO_AD_PUSH=1 requires ad-host/push.html with Push zone 12477536 and its official ad-host/sw.js. Browser opt-in is separate from native match alerts.
- GYRO_AD_VIDEO=1 requires a licensed public/sponsor.mp4. This is direct sponsorship playback without network billing, rewards or impression tracking.

Validate with provider test tags before enabling. Leave flags unset for missing assets. The parent offers switch must also be enabled. Android and Windows use the system browser for the first two links.
