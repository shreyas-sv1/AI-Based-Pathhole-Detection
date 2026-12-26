# SmartRoad services

Start with the [root setup guide](../README.md). The dashboard sends multipart uploads to Express. Express stages incoming media, calls FastAPI with the shared service key and commits positive reports to MongoDB. The browser retrieves photos from Express and annotated video from FastAPI.

- [React and Vite](dashboard/README.md)
- [Express and MongoDB](backend/README.md)
- [YOLO inference and evaluation](ai-service/README.md)
