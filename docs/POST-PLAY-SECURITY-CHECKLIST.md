# Post-Play-Store Production Security Flip Checklist

Once Google Play approves Finna (`in.hawayu.finna`) for **Production** (after the 14-day closed test finishes — earliest ~28 Dec 2026):

## 1. Add a demo account in Google Play Console (for future app updates)
1. Create a standard learner account on `https://study.hawayu.in` (e.g. `playreview@hawayu.in` with a strong password, no staff/admin roles).
2. In **Google Play Console → Finna → Policy → App content → App access**:
   - Select **All or some functionality is restricted**.
   - Add the demo email & password so future Google Play app-update reviews can test past the 20-question guest preview and check answers seamlessly.

## 2. Enable the Guest Preview & Login Wall (zero code changes required)
SSH into Oracle (`ssh ubuntu@152.67.31.231`) and add this single line to `/etc/mpsc/db.env`:

```bash
echo 'ANTI_SCRAPE_REQUIRE_LOGIN=true' | sudo tee -a /etc/mpsc/db.env
sudo systemctl restart ism-api
```

Then verify both sites stay healthy:

```bash
curl -fsS https://study.hawayu.in/api/health
curl -fsS -o /dev/null https://family.hawayu.in/
```

### What flipping `ANTI_SCRAPE_REQUIRE_LOGIN=true` turns on immediately
- Anonymous (logged-out) visitors can still preview the first **20 questions** (`offset=0`) on any exam/bank/paper and up to **10 individual question pages/day**.
- Going to **page 2+**, **checking/revealing answers & explanations**, **starting mocks**, or **starting study sets** prompts a free sign-in (`401` with inline **Sign in free →** link).
- Signed-in learners remain **unlimited** in total questions and answers (only bot-speed bursts are throttled).

## 3. Optional extra hardening later (also env-only, zero code changes)
- **High invisible daily safety ceiling** (stops slow 24/7 drip-scrapers while real students never hit it):
  ```bash
  # Optional lines in /etc/mpsc/db.env:
  ANTI_SCRAPE_AUTH_DAILY_QUESTIONS=600
  ANTI_SCRAPE_AUTH_DAILY_REVEALS=400
  ```
- **Cloudflare Free Proxy (orange cloud)** in front of `study.hawayu.in`:
  - Hides Oracle IP `152.67.31.231`.
  - Enable **Bot Fight Mode** and block cloud/datacenter ASNs (AWS/GCP/DigitalOcean/Hetzner) via a free WAF rule.
- **Forensic leak lookup:** If Finna explanations ever appear copied elsewhere, run:
  ```python
  from app.services.anti_scrape import decode_watermark, watermark_tag_for
  decode_watermark("<pasted leaked explanation text>")
  ```
  and match the returned 8-hex-char tag against `users.id` via `watermark_tag_for(user_id)`.
