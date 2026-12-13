const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const User = require('./User');

const Profile = sequelize.define('Profile', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true,
  },
  userId: {
    type: DataTypes.INTEGER,
    references: {
      model: User,
      key: 'id',
    },
  },
  trainingSchedule: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  bio: DataTypes.TEXT,
  city: DataTypes.STRING,
  country: DataTypes.STRING,
  club: DataTypes.STRING,
  clubId: DataTypes.INTEGER,
  /** Year the athlete joined their current club (shown in career when no transfers). */
  clubJoinedYear: DataTypes.INTEGER,
  clubLogo: DataTypes.STRING,
  /** Club org info (also mirrored into stats for older UI). */
  founded: DataTypes.INTEGER,
  stadium: DataTypes.STRING,
  stadiumId: DataTypes.INTEGER,
  capacity: DataTypes.INTEGER,
  league: DataTypes.STRING,
  position: DataTypes.STRING,
  stats: DataTypes.JSON,
  careerHistory: DataTypes.JSON,
  contact: DataTypes.JSON,
  coverPhoto: DataTypes.STRING,
  profilePhoto: DataTypes.STRING,
  age: DataTypes.INTEGER,
  ageGroup: DataTypes.STRING,
  achievements: DataTypes.JSON,
  matches: DataTypes.JSON,
  media: DataTypes.JSON,
  performanceTrend: DataTypes.JSON,
  coachAffiliation: {
    type: DataTypes.ENUM('club', 'independent', 'personal_trainer'),
    allowNull: true,
  },
  coachCategory: {
    type: DataTypes.ENUM(
      'general_trainer',
      'assistant_trainer',
      'fitness_trainer',
      'goalkeeper_trainer',
      'technical_trainer',
      'tactical_trainer',
      'psychological_trainer',
      'youth_trainer',
      'rehabilitation_trainer'
    ),
    allowNull: true,
  },
  liveVideos: {
    type: DataTypes.JSON, // [{ url, title, thumbnail, duration, date }]
    defaultValue: [],
  },
  /** YouTube channel ID (UC...) — shikuesit e live përdorin embed kur streameri transmeton në këtë kanal */
  youtubeChannelId: {
    type: DataTypes.STRING(32),
    allowNull: true,
  },
  /** Pro-only accent theme for public profile (default|gold|midnight|forest|crimson|ocean). */
  profileTheme: {
    type: DataTypes.STRING(32),
    allowNull: true,
    defaultValue: 'default',
  },
  /**
   * Per-field visibility: public | followers | private.
   * Email and phone default to private. Enforced on API responses.
   */
  privacy: {
    type: DataTypes.JSON,
    allowNull: true,
  },
  featured: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
});

Profile.belongsTo(User, { foreignKey: 'userId' });
User.hasOne(Profile, { foreignKey: 'userId' });

module.exports = Profile;