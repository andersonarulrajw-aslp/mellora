# Mellora is a static web app (HTML, CSS, JavaScript). nginx simply serves it.
FROM nginx:alpine
COPY web/ /usr/share/nginx/html/
EXPOSE 80
