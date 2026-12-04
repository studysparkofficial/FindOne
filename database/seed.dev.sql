-- ==============================================================================
-- DEVELOPMENT-ONLY SAMPLE DATA
-- WARNING: Never run this in production. These are synthetic profiles for local
-- development and testing only. In production, only real registered users with
-- explicit consent_discoverable = TRUE are matched.
-- ==============================================================================

INSERT INTO users (id, firebase_uid, email, email_verified, age_group, is_active)
VALUES
  ('11111111-1111-4111-8111-111111111101', 'dev-sample-maya', 'maya.dev@example.invalid', TRUE, 'adult_18_plus', TRUE),
  ('11111111-1111-4111-8111-111111111102', 'dev-sample-liam', 'liam.dev@example.invalid', TRUE, 'adult_18_plus', TRUE),
  ('11111111-1111-4111-8111-111111111103', 'dev-sample-sora', 'sora.dev@example.invalid', TRUE, 'adult_18_plus', TRUE),
  ('11111111-1111-4111-8111-111111111104', 'dev-sample-mateo', 'mateo.dev@example.invalid', TRUE, 'adult_18_plus', TRUE)
ON CONFLICT (firebase_uid) DO NOTHING;

INSERT INTO profiles (
  user_id, display_name, avatar_type, goals_text, experience_text,
  interests, connection_preferences, commitment_level, availability,
  preferred_language, is_discoverable, consent_discoverable, consent_ai_matching
)
VALUES
  (
    '11111111-1111-4111-8111-111111111101',
    'Maya Lin',
    'generated',
    'I want to become an AI engineer, build a human-centered technology startup, and collaborate with someone equally passionate about machine learning and meaningful products.',
    '2 years building full-stack TypeScript web apps, currently studying transformer architectures and shipping open-source tools.',
    ARRAY['Artificial Intelligence', 'Startups', 'Product Design', 'Open Source'],
    ARRAY['A startup co-founder', 'Someone with similar goals', 'A learning partner'],
    'deep',
    'evenings',
    'en',
    TRUE,
    TRUE,
    TRUE
  ),
  (
    '11111111-1111-4111-8111-111111111102',
    'Liam O''Connor',
    'generated',
    'Transitioning from mechanical engineering into robotics and embodied AI. Hoping to find a study and accountability partner to build weekly prototypes with.',
    '5 years in CAD and hardware prototyping, learning PyTorch and ROS2 on weekends.',
    ARRAY['Robotics', 'Artificial Intelligence', 'Hardware', 'Deep Work'],
    ARRAY['An accountability partner', 'A learning partner', 'Someone with complementary skills'],
    'steady',
    'weekends',
    'en',
    TRUE,
    TRUE,
    TRUE
  ),
  (
    '11111111-1111-4111-8111-111111111103',
    'Sora Takahashi',
    'generated',
    'Writing an illustrated science-fiction novel while learning interactive web storytelling. Looking for a creative collaborator or thoughtful friend who loves worldbuilding.',
    'Published two short stories and worked as a freelance visual designer for 3 years.',
    ARRAY['Creative Writing', 'Visual Design', 'Interactive Media', 'Philosophy'],
    ARRAY['A creative collaborator', 'A meaningful friend'],
    'steady',
    'flexible',
    'en',
    TRUE,
    TRUE,
    TRUE
  ),
  (
    '11111111-1111-4111-8111-111111111104',
    'Mateo Rivera',
    'generated',
    'Quiero construir herramientas educativas con inteligencia artificial para comunidades de habla hispana y viajar mientras trabajo en proyectos con impacto social.',
    'Software developer with 4 years in backend systems, mentoring junior devs locally.',
    ARRAY['EdTech', 'Artificial Intelligence', 'Travel', 'Mentorship'],
    ARRAY['Someone with similar goals', 'A startup co-founder', 'A mentor'],
    'deep',
    'flexible',
    'es',
    TRUE,
    TRUE,
    TRUE
  )
ON CONFLICT (user_id) DO NOTHING;
