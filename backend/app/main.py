import os

import cv2
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Database and routes
from app.database.db import init_db
from app.services.monitor_service import monitor
from app.routes.auth_routes import router as auth_router
from app.routes.dashboard_routes import router as dashboard_router
from app.routes.admin_routes import router as admin_router
from app.routes.monitor_routes import router as monitor_router
from app.routes.live_routes import router as live_router
from app.routes.assistance_routes import router as assistance_router
from app.routes.speech_routes import router as speech_router
from app.routes.patient_routes import router as patient_router
from app.routes.caregiver_routes import router as caregiver_router
from app.routes.contact_routes import router as contact_router

# Vision modules
from app.vision.camera import Camera
from app.vision.pose_detector import PoseDetector
from app.vision.movement_analyzer import MovementAnalyzer


# =====================================
# 0. FASTAPI APP (web server)
# =====================================

app = FastAPI(title="SafeMotion AI")

# Allowed websites that can call the API. Locally: http://localhost:5173.
# On Render, set ALLOWED_ORIGINS to your frontend address.
raw_allowed_origins = os.getenv("ALLOWED_ORIGINS", "")
allowed_origins = [
    origin.strip()
    for origin in (
        raw_allowed_origins or "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]

# When ALLOWED_ORIGINS is not explicitly configured (local dev), allow local and LAN
# origins so desktop, tablet, and mobile browsers on the same network can log in.
local_origin_regex = (
    None
    if raw_allowed_origins.strip()
    else r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=local_origin_regex,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Create the database tables when the server starts
@app.on_event("startup")
def startup():
    init_db()


@app.on_event("shutdown")
def shutdown():
    monitor.stop()


app.include_router(auth_router)
app.include_router(dashboard_router)
app.include_router(admin_router)
app.include_router(monitor_router)
app.include_router(live_router)
app.include_router(assistance_router)
app.include_router(speech_router)
app.include_router(patient_router)
app.include_router(caregiver_router)
app.include_router(contact_router)


# =====================================
# 1. POSE CONNECTIONS
# =====================================

POSE_CONNECTIONS = [

    # Face
    (0, 1), (1, 2), (2, 3), (3, 7),
    (0, 4), (4, 5), (5, 6), (6, 8),

    # Shoulders and arms
    (11, 12),
    (11, 13), (13, 15),
    (12, 14), (14, 16),

    # Hands
    (15, 17), (15, 19), (15, 21),
    (16, 18), (16, 20), (16, 22),

    # Torso
    (11, 23),
    (12, 24),
    (23, 24),

    # Left leg
    (23, 25),
    (25, 27),
    (27, 29),
    (29, 31),
    (27, 31),

    # Right leg
    (24, 26),
    (26, 28),
    (28, 30),
    (30, 32),
    (28, 32)
]


# =====================================
# 2. DISPLAY HELPER
# =====================================

def display_text(
    frame,
    text,
    position,
    color=(255, 255, 255),
    scale=0.65,
    thickness=2
):

    cv2.putText(
        frame,
        str(text),
        position,
        cv2.FONT_HERSHEY_SIMPLEX,
        scale,
        color,
        thickness,
        cv2.LINE_AA
    )

    return frame


# =====================================
# 3. DRAW POSE LANDMARKS
# =====================================

def draw_pose(frame, landmarks):

    if landmarks is None:
        return frame

    height, width = frame.shape[:2]
    visible_points = {}

    for index, landmark in enumerate(landmarks):

        visibility = getattr(
            landmark,
            "visibility",
            1.0
        )

        if visibility is None or visibility < 0.15:
            continue

        x = int(landmark.x * width)
        y = int(landmark.y * height)

        if not (0 <= x < width and 0 <= y < height):
            continue

        visible_points[index] = (x, y)

    # Draw connections
    for start, end in POSE_CONNECTIONS:

        if start not in visible_points:
            continue

        if end not in visible_points:
            continue

        cv2.line(
            frame,
            visible_points[start],
            visible_points[end],
            (255, 0, 0),
            2,
            cv2.LINE_AA
        )

    # Draw landmarks
    for x, y in visible_points.values():

        cv2.circle(
            frame,
            (x, y),
            7,
            (255, 255, 255),
            -1,
            cv2.LINE_AA
        )

        cv2.circle(
            frame,
            (x, y),
            5,
            (0, 255, 0),
            -1,
            cv2.LINE_AA
        )

    return frame


# =====================================
# 4. LANDMARK VALIDATION
# =====================================

def valid_pose(landmarks):

    if landmarks is None or len(landmarks) < 29:
        return False

    required = [
        11, 12,
        23, 24,
        25, 26,
        27, 28
    ]

    for index in required:

        visibility = getattr(
            landmarks[index],
            "visibility",
            1.0
        )

        if visibility is None or visibility < 0.25:
            return False

    return True


# =====================================
# 5. DISPLAY FALL STATUS
# =====================================

def display_fall_status(frame, fall_data):

    if fall_data is None:
        return frame

    fall_state = fall_data["fall_state"]
    fall_type = fall_data["fall_type"]

    if fall_state == "Fall Detected":

        color = (0, 0, 255)

    elif fall_state == "Possible Fall":

        color = (0, 165, 255)

    else:

        color = (0, 255, 0)

    height, width = frame.shape[:2]

    x = max(20, width - 410)

    # Fall state
    display_text(
        frame,
        f"FALL: {fall_state}",
        (x, 35),
        color,
        0.65,
        2
    )

    # Fall type
    display_text(
        frame,
        f"TYPE: {fall_type}",
        (x, 70),
        color,
        0.55,
        2
    )

    # Detection status
    display_text(
        frame,
        f"STATUS: {fall_data['detection_status']}",
        (x, 105),
        (255, 255, 255),
        0.43,
        1
    )

    # Body angle
    display_text(
        frame,
        f"BODY ANGLE: {fall_data['body_angle']}",
        (x, 140),
        (255, 255, 255),
        0.48,
        1
    )

    # Quick vertical drop
    display_text(
        frame,
        f"QUICK DROP: {fall_data['vertical_drop']}",
        (x, 170),
        (255, 255, 255),
        0.45,
        1
    )

    # Baseline displacement
    display_text(
        frame,
        f"BASELINE DROP: {fall_data['baseline_drop']}",
        (x, 200),
        (255, 255, 255),
        0.45,
        1
    )

    # Gradual displacement
    display_text(
        frame,
        f"GRADUAL DROP: {fall_data['gradual_drop']}",
        (x, 230),
        (255, 255, 255),
        0.45,
        1
    )

    # Angle change
    display_text(
        frame,
        f"ANGLE CHANGE: {fall_data['angle_change']}",
        (x, 260),
        (255, 255, 255),
        0.45,
        1
    )

    # Descent duration
    display_text(
        frame,
        f"DESCENT TIME: {fall_data['descent_duration']}s",
        (x, 290),
        (255, 255, 255),
        0.45,
        1
    )

    # Fall direction (optional)
    direction = fall_data.get(
        "fall_direction",
        "Unknown"
    )

    display_text(
        frame,
        f"DIRECTION: {direction}",
        (x, 320),
        (255, 255, 255),
        0.45,
        1
    )

    return frame


# =====================================
# 6. DISPLAY MOVEMENT ANALYSIS
# =====================================

def display_analysis(
    frame,
    posture_data,
    walking_data,
    knee_data,
    hip_data,
    trunk_data,
    rotation_data
):

    # POSTURE
    display_text(
        frame,
        f"Posture: {posture_data['movement']}",
        (20, 35),
        (0, 255, 255)
    )

    # ACTIVITY
    display_text(
        frame,
        f"Activity: {walking_data['activity']}",
        (20, 70),
        (0, 255, 0)
    )

    # DIRECTION
    display_text(
        frame,
        f"Direction: {walking_data['walking_direction']}",
        (20, 105),
        (255, 255, 0)
    )

    # MOVEMENT SCORE
    display_text(
        frame,
        f"Movement Score: {walking_data['movement_score']}",
        (20, 140),
        (255, 255, 255)
    )

    # KNEE ANGLES
    display_text(
        frame,
        f"2D Left Knee: {knee_data['left_knee_angle']}",
        (20, 190)
    )

    display_text(
        frame,
        f"2D Right Knee: {knee_data['right_knee_angle']}",
        (20, 220)
    )

    # HIP ANGLES
    display_text(
        frame,
        f"2D Left Hip: {hip_data['left_hip_angle']}",
        (20, 255)
    )

    display_text(
        frame,
        f"2D Right Hip: {hip_data['right_hip_angle']}",
        (20, 285)
    )

    # TRUNK ANALYSIS
    display_text(
        frame,
        f"Trunk Inclination: {trunk_data['trunk_inclination_3d']}",
        (20, 325)
    )

    display_text(
        frame,
        f"Forward/Backward: {trunk_data['forward_backward_angle']}",
        (20, 355)
    )

    display_text(
        frame,
        f"Left/Right: {trunk_data['left_right_angle']}",
        (20, 385)
    )

    # BODY ROTATION
    display_text(
        frame,
        f"Body Rotation: {rotation_data['rotation_difference']}",
        (20, 425)
    )

    # WALKING DIAGNOSTICS
    display_text(
        frame,
        f"Left Foot Lift: {walking_data['left_foot_lift']}",
        (20, 465),
        (200, 255, 200),
        0.5
    )

    display_text(
        frame,
        f"Right Foot Lift: {walking_data['right_foot_lift']}",
        (20, 490),
        (200, 255, 200),
        0.5
    )

    display_text(
        frame,
        f"Alternations: {walking_data['alternating_steps']}",
        (20, 515),
        (200, 255, 200),
        0.5
    )

    return frame


# =====================================
# 7. TERMINAL FALL DIAGNOSTICS
# =====================================

def print_fall_diagnostics(fall_data):

    if fall_data is None:
        return

    print(
        f"Fall: {fall_data['fall_state']} | "
        f"Type: {fall_data['fall_type']} | "
        f"Status: {fall_data['detection_status']} | "
        f"Angle: {fall_data['body_angle']} | "
        f"Quick Drop: {fall_data['vertical_drop']} | "
        f"Baseline Drop: {fall_data['baseline_drop']} | "
        f"Gradual Drop: {fall_data['gradual_drop']} | "
        f"Angle Change: {fall_data['angle_change']} | "
        f"Descent: {fall_data['descent_duration']}s | "
        f"Direction: {fall_data.get('fall_direction', 'Unknown')}"
    )


# =====================================
# 8. CAMERA MONITORING (run separately)
# =====================================
# This loop is NOT run when the server starts.
# Start it with:  python run_monitor.py

def run_monitor():

    camera = Camera()
    detector = PoseDetector()
    analyzer = MovementAnalyzer()

    if not camera.is_available():

        print("Webcam not available!")
        return

    print("SafeStep AI: Movement monitoring started!")
    print("------------------------------------------")
    print("Green dots: Body landmarks")
    print("Blue lines: Skeleton connections")
    print("Posture: Standing / Sitting / Other")
    print("Activity: Stationary / Walking / Walking in Place")
    print("Direction: Forward / Backward / Left / Right / In Place")
    print("Fall: Normal / Possible Fall / Fall Detected")
    print("Fall patterns: Quick Fall / Slow Fall / Collapse")
    print("Fall direction: Unknown unless provided by analyzer")
    print("Press Q to exit.")
    print("------------------------------------------")

    frame_count = 0

    try:

        while True:

            frame = camera.get_frame()

            if frame is None:

                print("Failed to capture frame.")
                break

            frame_count += 1

            detection = detector.detect_all(frame)

            landmarks_list = detection.get("pose_landmarks", [])
            world_landmarks_list = detection.get("pose_world_landmarks", [])

            fall_data = None

            if landmarks_list:

                person = landmarks_list[0]

                person_3d = (
                    world_landmarks_list[0]
                    if world_landmarks_list
                    else None
                )

                frame = draw_pose(frame, person)

                fall_data = analyzer.analyze_fall(person)

                if (
                    person_3d is not None
                    and valid_pose(person)
                    and valid_pose(person_3d)
                ):

                    posture_data = analyzer.detect_standing(person_3d)
                    knee_data = analyzer.analyze_knee(person)
                    hip_data = analyzer.analyze_hip(person)
                    knee_3d_data = analyzer.analyze_knee_3d(person_3d)
                    hip_3d_data = analyzer.analyze_hip_3d(person_3d)
                    trunk_data = analyzer.analyze_trunk_inclination(person_3d)
                    trunk_direction = analyzer.analyze_trunk_direction(person_3d)
                    rotation_data = analyzer.analyze_body_rotation(person_3d)
                    walking_data = analyzer.analyze_walking(person)

                    frame = display_analysis(
                        frame,
                        posture_data,
                        walking_data,
                        knee_data,
                        hip_data,
                        trunk_data,
                        rotation_data
                    )

                    if frame_count % 15 == 0:

                        print(
                            f"Posture: {posture_data['movement']} | "
                            f"Activity: {walking_data['activity']} | "
                            f"Direction: {walking_data['walking_direction']} | "
                            f"Score: {walking_data['movement_score']}"
                        )

                else:

                    display_text(
                        frame,
                        "Movement landmarks not sufficiently visible",
                        (20, 70),
                        (0, 165, 255)
                    )

                if frame_count % 15 == 0:

                    print_fall_diagnostics(fall_data)

            else:

                display_text(
                    frame,
                    "No human detected",
                    (20, 35),
                    (0, 0, 255)
                )

                fall_data = analyzer.analyze_fall(None)

                if frame_count % 15 == 0:

                    print_fall_diagnostics(fall_data)

            frame = display_fall_status(frame, fall_data)

            cv2.imshow("SafeStep AI - Movement Monitoring", frame)

            if cv2.waitKey(1) & 0xFF == ord("q"):
                break

    except KeyboardInterrupt:

        print("\nSafeStep AI stopped.")

    except Exception as error:

        print(f"\nSafeStep AI error: {error}")
        raise

    finally:

        camera.release()
        detector.close()
        cv2.destroyAllWindows()

        print("Camera and detector resources released.")