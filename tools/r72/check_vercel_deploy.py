import urllib.request
import json
import time
import re

url_base = 'https://mondal-coachingmondal-coaching.vercel.app'
print('Checking Vercel build status...')

# Poll version.json for up to 90 seconds
for attempt in range(18):
    time.sleep(5)
    try:
        ver = json.loads(urllib.request.urlopen(f'{url_base}/version.json?t={int(time.time())}').read().decode())
        print(f'Attempt {attempt+1}: version = {ver}')
        
        # Check bundle
        html = urllib.request.urlopen(f'{url_base}/?t={int(time.time())}').read().decode('utf-8')
        m = re.findall(r'/assets/index-[^"]+\.js', html)
        if m:
            js = urllib.request.urlopen(f'{url_base}{m[0]}').read().decode('utf-8', errors='ignore')
            # Check for our new code in bundle
            if 'opts?.examStartTime' in js or 'examStartTime' in js:
                print('Bundle contains latest build code!')
                print('Vercel deployment is READY!')
                sys.exit(0)
    except Exception as e:
        print(f'Attempt {attempt+1} error:', e)

print('Timeout waiting for Vercel ready.')
