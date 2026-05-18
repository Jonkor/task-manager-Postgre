import { Sequelize, DataTypes } from 'sequelize';
import type { Model, InferAttributes, InferCreationAttributes, CreationOptional } from 'sequelize';

// const sequelize = new Sequelize('postgres://user:pass@example.com:5432/dbname')

const sequelize = new Sequelize('taskmanagerapi', 'postgres', 'basededatos', {
    host: 'localhost',
    dialect: 'postgres' 
  });

//   try {
//     await sequelize.authenticate();
//     console.log('Connection has been established successfully.');
//   } catch (error) {
//     console.error('Unable to connect to the database:', error);
//   }

sequelize.authenticate().then(() => {
   console.log('Connection has been established successfully.');
}).catch((error) => {
   console.error('Unable to connect to the database: ', error);
});

interface UserModel extends Model<InferAttributes<UserModel>, InferCreationAttributes<UserModel>> {
  id: CreationOptional<string>;
  name: string;
  email: string;
  age: number;
  password: string;
  tokens?: object;
}

const User = sequelize.define<UserModel>(
   'user',
   {
     // Model attributes are defined here
     id: {
      type: DataTypes.UUID,
      // type: DataTypes.BIGINT,
      defaultValue: DataTypes.UUIDV4,
      // autoIncrement: true,
      primaryKey: true
     },
     name: {
       type: DataTypes.TEXT,
       allowNull: false
     },
     email: {
       type: DataTypes.STRING,
       allowNull: false,
       unique: true,
       validate:{
        isEmail: true,
       }
     },
     age: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isPositive(value: number){
          if(value < 0){
            throw new Error('Age must be a positive number');
          }    
        }
      }
     },
     password: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        isGreaterThan(value: string){
          if(value.length < 7){
            throw new Error('Password must be greater than 6 characters');
          }
        },

        notPassword(value: string){
          if(value.toLowerCase().includes('password')){
            throw new Error('Password cannot contain password');
          }
        }
      }
     },
     tokens: {
      type: DataTypes.JSONB      
     },
   },
   {
     // Other model options go here
   },
 );

interface TaskModel extends Model<InferAttributes<TaskModel>, InferCreationAttributes<TaskModel>> {
  id: CreationOptional<string>;
  description: string;
  completed: CreationOptional<boolean>;
  userId?: string;
}

 const Task = sequelize.define<TaskModel>(
  'task',
  {
    // Model attributes are defined here
    id: {
      type: DataTypes.UUID,
      // type: DataTypes.BIGINT,      
      // autoIncrement: true,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true
     },
    description: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    completed: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
  },
  {
    // Other model options go here
  },
);

User.hasMany(Task, {
  foreignKey: 'userId',
  onDelete: 'CASCADE',
  onUpdate: 'CASCADE',  
});
Task.belongsTo(User);

 (async () => {
  await sequelize.sync({force: true});
  // Code here
  const user = await User.create({ name: 'Laura', email: 'JOHN@dsds.com', age: 26, password: 'dskji23jkj' });

  const task = await Task.create({ description: 'hoola', completed: true, userId: user.id });
  // Jane exists in the database now!
  console.log(user instanceof User); // true
})();
