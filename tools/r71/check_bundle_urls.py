import urllib.request
import re

html = urllib.request.urlopen('https://mondal-coachingmondal-coaching.vercel.app/').read().decode('utf-8')
m = re.search(r'/assets/index-[^"]+\.js', html)
js = urllib.request.urlopen('https://mondal-coachingmondal-coaching.vercel.app' + m.group(0)).read().decode('utf-8', errors='ignore')

# Find BACKEND_V2_URL
m2 = re.findall(r'https?://[a-zA-Z0-9\.\:\-]+', js)
for u in sorted(set(m2)):
    if any(k in u for k in ['script.google.com', 'sslip.io', 'smartqueue', '187.127.191.163', 'vercel', 'firebase']):
        print(u)
