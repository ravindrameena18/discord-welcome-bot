# Gyro advertising

Monetag Direct Link 12477554 opens only on an explicit View ad click. The landing page and shared player home use a normal HTTPS link. Android and Windows hand external navigation to the default browser. No reward, notification permission, or automatic redirect is associated with this link. Do not test by generating ad clicks.

The web download page and shared Android, Windows and web player home embed In-Page Push 12477534 and Vignette 12481995. Set GYRO_MONETAG_LANDING_IPP=0 to disable both. The popup is limited to once per 24 hours per browser profile.

Serve only gyro/ad-host on the dedicated gyro-esports-offers.onrender.com static site. Never move these scripts onto the player origin. The iframe needs its own storage and cannot navigate the top page. Do not click live ads during testing.
