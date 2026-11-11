from PIL import Image

img1 = Image.open('verify72/top.png')
img2 = Image.open('verify72/all_exams_scroll.png')

# Create a side-by-side image
w = img1.width + img2.width
h = max(img1.height, img2.height)

combined = Image.new('RGB', (w, h), (15, 23, 42))
combined.paste(img1, (0, 0))
combined.paste(img2, (img1.width, 0))

combined.save('verify72/form.png')
print('Successfully saved combined side-by-side verification to verify72/form.png')
