import { describe, expect, it } from 'vitest';
import { badName } from './names';

describe('username filter', () => {
  it('refuses swearing, slurs and the usual tricks to hide them', () => {
    for (const n of ['fuck', 'FuckYou', 'xX_fuck_Xx', 'f_u_c_k', 'fuuuuck', 'Sh1tHead', '5hit', 'big_d1ck', 'BigDick', 'dick99', 'a55hole', 'n1gger', 'N_i_g_g_a',
      'nigggger', 'f4ggot', 'Hitler88', 'h1t1er', 'fu9ck', 'randi', 'naziboy', 'white1488', 'kys_noob', 'Rape_u', 'Ass', 'Madarchod', 'bh3nchod', 'chut1ya', 'bsdk', 'MC_BC', 'penchod_1', 'S3xy', 'w4nker'])
      expect(badName(n), n).toBe(true);
  });
  it('allows ordinary names that only look close', () => {
    for (const n of ['Ekam1', 'paper', 'alice', 'Alice_1', 'nicename', 'badname', 'Scunthorpe', 'Cassandra', 'Bass_Player', 'Classic', 'Assassin', 'Grape', 'GrapeSoda', 'Raccoon', 'Therapist',
      'Hancock', 'Peacock', 'Dickens', 'Dickson', 'Nigeria', 'Niger_7', 'Nigel', 'Pakistan', 'Sussex', 'Essex_Lad', 'Titan', 'TitanX', 'Analyst', 'Document', 'Cumberland', 'Arsenal', 'Arsenal_Fan',
      'Spicy', 'Harshit', 'Ishita', 'Akshit_07', 'Rakshit', 'Dikshit', 'Brandi', 'Mr_Lau', 'Miranda', 'Grandiose', 'Gandalf', 'Gandhi', 'Gandhi_ji', 'Nazir', 'Nazia', 'Singh', 'Kaur', 'Ekampreet', 'Harpreet', 'Lunar', 'Lundgren',
      'Rockstar', 'Snip', 'PixelPanda', 'Cocktail', 'Shuttle', 'Mitsubishi', 'Chutney', 'Randy', 'Chandi', 'Mirandi', 'Night_Owl', 'Player99', 'Sexton', 'Japan', 'Homer', 'Mongoose', 'Swank', 'Laudable', 'Gur_90266', 'Prickly', 'Crappie', 'Saskia', 'Harambe', 'Titanic', 'Button', 'Kitty', 'Kitten', 'Bitcoin', 'Shiva', 'Shivam', 'Tanya', 'Katty', 'Rasputin', 'Tatiana', 'Sandip', 'Randhir', 'Randhawa', 'Sikandar', 'Chodak', 'RPS_King', 'Rapper', 'RapperKing', 'Milford', 'Poornima', 'Ignazio', 'Sweetwater', 'Whittler', 'Snazzy', 'Isis', 'Eshita', 'Bhushit', 'StopWatch', 'PussyCat'])
      expect(badName(n), n).toBe(false);
  });
});
