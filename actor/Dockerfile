FROM apify/actor-node:22
COPY package*.json ./
RUN npm --quiet set progress=false && npm install --include=dev
COPY . ./
CMD ["npx", "tsx", "src/main.ts"]
