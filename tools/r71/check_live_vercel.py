import urllib.request
import re

url = 'https://mondal-coachingmondal-coaching.vercel.app/'
html = urllib.request.urlopen(url).read().decode('utf-8')
bundles = re.findall(r'/assets/[^"]+\.js', html)
print('Found bundles:', bundles)

found_target = False
for b in bundles:
    b_url = 'https://mondal-coachingmondal-coaching.vercel.app' + b
    try:
        content = urllib.request.urlopen(b_url).read().decode('utf-8', errors='ignore')
        if 'সব পরীক্ষা থেকে বেছে নিন' in content:
            print(f'MATCH found in {b}!')
            found_target = True
            break
    except Exception as e:
        print(f'Error fetching {b}: {e}')

print('Vercel Ready & Verified:', found_target)
