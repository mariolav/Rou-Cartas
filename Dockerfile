# Lightweight Nginx image to serve the static RoU-Cartas web app
FROM nginx:alpine

# Remove default Nginx static assets
RUN rm -rf /usr/share/nginx/html/*

# Copy the single-file Truco & Conga app as the default index page
COPY truco_uruguayo.html /usr/share/nginx/html/index.html

# Expose standard HTTP port inside the container
EXPOSE 80

# Run Nginx in the foreground
CMD ["nginx", "-g", "daemon off;"]