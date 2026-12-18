# 선전 지하철 PWA (深圳地铁)
정적 PWA — 빌드 불필요. HTTPS(또는 localhost)로 서빙해야 서비스워커/설치가 동작합니다.
- 로컬 테스트: `python3 -m http.server 8000` → http://localhost:8000
- 배포: GitHub Pages / Cloudflare Pages / PWAdeployer 에 폴더째 올리면 됩니다.
- 데이터 갱신: data.js (window.METRO). 기준일 2026-12-19. 첫차·막차·요금은 추정치.
