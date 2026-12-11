# RapidRescue – Emergency Ambulance Management System

RapidRescue is an emergency ambulance management platform designed to connect patients with nearby available ambulance drivers. It streamlines emergency requests, driver dispatch, real-time location tracking, and estimated arrival time prediction.

## Key Features

### Patient Application
- Patient registration and authentication.
- Emergency SOS request creation.
- Capture and submission of emergency photographs and location coordinates.
- Real-time ambulance tracking.

### Driver Application
- Driver registration and document submission.
- Driver availability management (online/offline).
- Background GPS location tracking.
- Emergency request acceptance and status updates.

### Backend Services
- RESTful APIs built with FastAPI.
- PostgreSQL database integration using SQLAlchemy.
- Database schema management using Alembic.
- Real-time communication using WebSockets.
- Nearby verified and available driver identification.
- Machine learning-based ambulance ETA prediction.
- Emergency severity prediction service.

## System Architecture

The platform consists of three primary components:

1. **Patient App:** Allows patients to raise emergency requests and track assigned ambulances.
2. **Driver App:** Allows ambulance drivers to manage availability, receive requests, and share live locations.
3. **Backend:** Handles authentication, emergency processing, driver dispatch, database operations, real-time communication, and ML-based predictions.

## Technology Stack

| Component | Technologies |
|---|---|
| Backend | Python, FastAPI |
| Database | PostgreSQL |
| ORM | SQLAlchemy |
| Migrations | Alembic |
| Mobile Applications | React Native, Expo |
| Languages | TypeScript, JavaScript |
| Real-time Communication | WebSockets |
| Machine Learning | Scikit-learn, PyTorch |
| Platform | Android |

## Project Structure

```text
RapidRescue/
├── Rapid_Rescue_backend/
│   ├── app/
│   ├── alembic/
│   ├── tests/
│   ├── static/
│   └── RapidRescue/
├── Patient_app/
├── Driver_app/
├── .gitignore
└── README.md
```

## Core Emergency Workflow

1. A patient submits an emergency request through the Patient App.
2. The backend identifies a suitable nearby, verified, available driver.
3. The driver receives and accepts the emergency request.
4. The driver's GPS location is shared with the backend.
5. The patient tracks the ambulance through real-time updates.
6. The ETA prediction service estimates arrival time.
7. The driver updates the emergency status upon completion.

## Getting Started

### Clone the Repository

```bash
git clone https://github.com/GokulSrinivasan17/RapidRescue.git
cd RapidRescue
```

### Backend Setup

```bash
cd Rapid_Rescue_backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Configure PostgreSQL and the required environment variables before starting the backend.

API documentation: http://127.0.0.1:8000/docs

### Mobile Application Setup

Open either `Patient_app` or `Driver_app`.

```bash
npm install
npx expo start
```

Configure the API endpoint and required environment variables for each application.

## Machine Learning Models

- **ETA Prediction:** Estimates ambulance arrival time.
- **Severity Prediction:** Supports emergency severity classification.

The backend includes trained model artifacts used by its prediction services.

## Project Status

RapidRescue is an emergency management software project demonstrating mobile application development, REST API development, real-time communication, GPS tracking, and machine learning integration.

## Author

**Gokul Srinivasan**

GitHub: https://github.com/GokulSrinivasan17
